#!/usr/bin/env bash
# Sourced only after account, role and state backend checks.
owns() { jq -e --arg type "$1" 'any(.[]; .type==$type)' "$report/resources.json" >/dev/null; }

drain() {
  local status query job i
  if owns aws_batch_job_queue; then
    for ((i=0;i<30;i++)); do
      : > "$scratch/active"
      for status in SUBMITTED PENDING RUNNABLE STARTING RUNNING; do
        aws batch list-jobs --job-queue "$name" --job-status "$status" |
          jq -r '.jobSummaryList[].jobId' >> "$scratch/active"
      done
      [[ -s "$scratch/active" ]] || break
      while read -r job; do
        aws batch terminate-job --job-id "$job" --reason "Closing dev stack" >/dev/null
      done < "$scratch/active"
      sleep 5
    done
    [[ ! -s "$scratch/active" ]] || { echo "Batch still active" >&2; return 1; }
    for status in SUCCEEDED FAILED; do
      aws batch list-jobs --job-queue "$name" --job-status "$status" |
        jq -r '.jobSummaryList[].jobId' >> "$scratch/jobs"
    done
  fi
  if owns aws_athena_workgroup; then
    aws athena list-query-executions --work-group "$name" | jq -r '.QueryExecutionIds[]' > "$report/queries"
    while read -r query; do
      for ((i=0;i<30;i++)); do
        status=$(aws athena get-query-execution --query-execution-id "$query" | jq -er .QueryExecution.Status.State)
        case "$status" in
          SUCCEEDED|CANCELLED|FAILED) break ;;
          QUEUED|RUNNING) aws athena stop-query-execution --query-execution-id "$query" ;;
          *) return 1 ;;
        esac
        sleep 2
      done
      [[ $i -lt 30 ]] || { echo "Athena still active" >&2; return 1; }
    done < "$report/queries"
  fi
}

remove_runtime_data() {
  local bucket upload partition
  if owns aws_glue_catalog_table; then
    aws glue get-partitions --database-name "$database" --table-name positions |
      jq -c '.Partitions[].Values' > "$report/partitions"
    while read -r partition; do
      aws glue delete-partition --database-name "$database" --table-name positions --partition-values "$partition"
    done < "$report/partitions"
  fi
  jq -r '.[]|select(.type=="aws_s3_bucket")|.bucket' "$report/resources.json" > "$scratch/buckets"
  while read -r bucket; do
    aws s3api list-multipart-uploads --bucket "$bucket" --expected-bucket-owner "$account" |
      jq -c '.Uploads[]?|{Key,UploadId}' > "$scratch/uploads"
    while read -r upload; do
      aws s3api abort-multipart-upload --bucket "$bucket" --expected-bucket-owner "$account" --cli-input-json "$upload"
    done < "$scratch/uploads"
  done < "$scratch/buckets"
}

# Query even after an interrupted run with an empty state. A match never authorizes deletion.
remaining() {
  local ip
  aws s3api list-buckets | jq -r --arg n "$name" '.Buckets[].Name|select(.==$n+"-data" or .==$n+"-results" or .==$n+"-truth")'
  aws ecr describe-repositories | jq -r --arg n "$name" '.repositories[]|select(.repositoryName==$n)|.repositoryArn'
  aws athena list-work-groups | jq -r --arg n "$name" '.WorkGroups[].Name|select(.==$n)'
  aws glue get-databases | jq -r --arg n "$database" '.DatabaseList[].Name|select(.==$n)'
  aws logs describe-log-groups --log-group-name-prefix "/aws/batch/$name" |
    jq -r --arg n "/aws/batch/$name" '.logGroups[]|select(.logGroupName==$n)|.arn'
  aws batch describe-job-queues | jq -r --arg n "$name" '.jobQueues[]|select(.jobQueueName==$n)|.jobQueueArn'
  aws batch describe-compute-environments |
    jq -r --arg n "$name" '.computeEnvironments[]|select(.computeEnvironmentName==$n)|.computeEnvironmentArn'
  aws batch describe-job-definitions --job-definition-name "$name" --status ACTIVE | jq -r '.jobDefinitions[].jobDefinitionArn'
  aws iam list-roles | jq -r --arg n "$name" '.Roles[]|select(.RoleName==$n+"-task" or .RoleName==$n+"-execution")|.Arn'
  while read -r ip; do
    aws ec2 describe-network-interfaces --filters "Name=addresses.private-ip-address,Values=$ip" \
      "Name=subnet-id,Values=$(jq -er .subnet_id <<<"$TF_VAR_network")" | jq -r '.NetworkInterfaces[].NetworkInterfaceId'
  done < "$scratch/ips"
}

cleanup() {
  local expires="" i job
  echo "Cleanup $name in $region. On failure inspect $report and retry make cleanup-aws." >&2
  if [[ $mode == cycle ]]; then expires=$TF_VAR_expires_at; fi
  tf plan -destroy -input=false -out="$scratch/destroy.tfplan"
  tf show -json "$scratch/destroy.tfplan" | jq -e --arg name "$name" --arg stack "$stack" \
    --arg account "$account" --arg region "$region" --arg backend "$backend" --arg database "$database" \
    --arg expires "$expires" -f tests/aws/destroy.jq > "$report/resources.json"
  : > "$scratch/jobs"
  if [[ -s "$report/job-id" ]]; then
    cat "$report/job-id" >> "$scratch/jobs"
  fi
  drain
  sort -u "$scratch/jobs" > "$report/jobs"
  : > "$scratch/ips"
  while read -r job; do
    aws batch describe-jobs --jobs "$job" |
      jq -r '.jobs[].container.networkInterfaces[]?.privateIpv4Address // empty' >> "$scratch/ips"
  done < "$report/jobs"
  remove_runtime_data
  tf apply -input=false "$scratch/destroy.tfplan"
  tf show -json | jq -e '[.values.root_module | .. | objects | select(.mode?=="managed")] | length==0' >/dev/null
  for ((i=0;i<20;i++)); do
    remaining > "$report/remaining"
    if [[ ! -s "$report/remaining" ]]; then
      echo "Verified removal of $name in $region" | tee "$report/cleanup"
      return 0
    fi
    sleep 6
  done
  echo "Resources still visible for $name in $region. Inspect and retry make cleanup-aws." >&2
  cat "$report/remaining" >&2
  return 1
}
