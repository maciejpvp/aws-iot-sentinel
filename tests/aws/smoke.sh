#!/usr/bin/env bash
# Sourced by dev.sh. Never print object bodies, coordinates or Athena result rows.
smoke() {
  local data results queue definition database workgroup job status query key i
  data=$(jq -er .buckets.data "$inventory")
  results=$(jq -er .buckets.results "$inventory")
  queue=$(jq -er .batch.queue "$inventory")
  definition=$(jq -er .batch.definition "$inventory")
  database=$(jq -er .database "$inventory")
  workgroup=$(jq -er .workgroup "$inventory")
  go run ./cmd/worker -input testdata -job control/r01/duplicate-job.json -output "$scratch/local"

  jq -er '.objects[].key' testdata/control/r01/duplicate.json > "$scratch/objects"
  printf '%s\n' control/r01/duplicate.json control/r01/duplicate-job.json >> "$scratch/objects"
  while read -r key; do
    aws s3api put-object --bucket "$data" --key "$key" --body "testdata/$key" \
      --expected-bucket-owner "$account" --if-none-match '*' >/dev/null
  done < "$scratch/objects"

  job=$(aws batch submit-job --job-name "$queue" --job-queue "$queue" --job-definition "$definition" | jq -er .jobId)
  printf '%s\n' "$job" > "$report/job-id"
  for ((i=0;i<180;i++)); do
    aws batch describe-jobs --jobs "$job" > "$scratch/job"
    status=$(jq -er '.jobs[0].status' "$scratch/job")
    case "$status" in
      SUCCEEDED) break ;;
      FAILED) echo "Batch failed: $job" >&2; return 1 ;;
    esac
    sleep 5
  done
  [[ $status == SUCCEEDED ]] || { echo "Batch timed out: $job" >&2; return 1; }
  jq -er '.jobs[0].container.logStreamName' "$scratch/job" > "$report/log-stream"
  for ((i=0;i<15;i++)); do
    if aws logs get-log-events --log-group-name "$(jq -er .batch.log_group "$inventory")" \
      --log-stream-name "$(cat "$report/log-stream")" --start-from-head --limit 100 |
      jq -e 'any(.events[]; .message | contains("stage=register partitions=1"))' >/dev/null; then
      break
    fi
    sleep 2
  done
  [[ $i -lt 15 ]] || { echo "Missing Batch log" >&2; return 1; }

  aws s3api get-object --bucket "$data" --key control/r01/duplicate/clean.json "$scratch/clean.json" >/dev/null
  key=$(jq -er '.partitions[0].key | select(startswith("clean/positions/v1/"))' "$scratch/clean.json")
  aws s3api get-object --bucket "$data" --key "$key" "$scratch/remote.parquet" >/dev/null
  aws glue get-partition --database-name "$database" --table-name positions --partition-values r01 duplicate 2026-03-02 |
    jq -e --arg location "s3://$data/${key%/*}/" '.Partition.StorageDescriptor.Location==$location' >/dev/null

  query=$(aws athena start-query-execution --work-group "$workgroup" --query-execution-context "Database=$database" \
    --query-string file://tests/aws/positions.sql | jq -er .QueryExecutionId)
  printf '%s\n' "$query" > "$report/query-id"
  for ((i=0;i<60;i++)); do
    aws athena get-query-execution --query-execution-id "$query" > "$scratch/query"
    status=$(jq -er .QueryExecution.Status.State "$scratch/query")
    case "$status" in
      SUCCEEDED) break ;;
      FAILED|CANCELLED) echo "Athena failed: $query" >&2; return 1 ;;
    esac
    sleep 2
  done
  [[ $status == SUCCEEDED ]] || { echo "Athena timed out: $query" >&2; return 1; }
  jq -e --arg prefix "s3://$results/queries/" '.QueryExecution.ResultConfiguration.OutputLocation | startswith($prefix)' "$scratch/query" >/dev/null
  aws athena get-query-results --query-execution-id "$query" > "$scratch/query.json"
  jq -e --slurpfile schema contracts/v1/tables.json '
    [.ResultSet.ResultSetMetadata.ColumnInfo[] | [.Name,.Type]] ==
    [$schema[0].tables["clean.positions"].columns[] | [.name, (if .type=="string" then "varchar" else .type end)]]' \
    "$scratch/query.json" >/dev/null
  go run ./tests/aws "$scratch"
  jq -e '.QueryExecution.Statistics.DataScannedInBytes | select(. > 0)' "$scratch/query" > "$report/bytes-scanned"
  cp "$scratch/clean.json" "$report/clean.json"
  echo "Batch, Glue, Parquet and Athena agree with local Clean."
}
