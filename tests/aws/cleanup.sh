#!/usr/bin/env bash
# Sourced only after account, role and state backend checks.
owns() { jq -e --arg type "$1" 'any(.[]; .type==$type)' "$report/resources.json" >/dev/null; }

drain() {
  local status query job i
  if owns aws_scheduler_schedule; then
    aws scheduler get-schedule --group-name default --name "$name" |
      jq -e --arg arn "arn:aws:states:$region:$account:stateMachine:$name" \
        'select(.Target.Arn==$arn) | {Name,GroupName,ScheduleExpression,EndDate,FlexibleTimeWindow,Target,State:"DISABLED"}' > "$scratch/disable.json"
    aws scheduler update-schedule --cli-input-json "file://$scratch/disable.json" >/dev/null
  fi
  if owns aws_iot_topic_rule; then
    aws iot disable-topic-rule --rule-name "$database"
  fi
  if owns aws_sfn_state_machine; then
    local machine execution
    machine=$(jq -er '.[]|select(.type=="aws_sfn_state_machine")|.arn' "$report/resources.json")
    aws stepfunctions list-executions --state-machine-arn "$machine" --status-filter RUNNING |
      jq -r '.executions[].executionArn' > "$report/executions"
    while read -r execution; do
      aws stepfunctions stop-execution --execution-arn "$execution" >/dev/null
    done < "$report/executions"
    for ((i=0;i<20;i++)); do
      if aws stepfunctions list-executions --state-machine-arn "$machine" --status-filter RUNNING |
        jq -e '.executions==[]' >/dev/null; then break; fi
      sleep 3
    done
    [[ $i -lt 20 ]] || { echo "Workflow still active" >&2; return 1; }
  fi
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
  if owns aws_athena_workgroup; then
    # Only remove temporary databases created by successful DDL in this workgroup.
    local query schema
    while read -r query; do
      schema=$(aws athena get-query-execution --query-execution-id "$query" |
        jq -r --arg n "$database" '.QueryExecution|select(.Status.State=="SUCCEEDED")|.Query
          |select(test("^CREATE DATABASE "+$n+"_[a-f0-9]{32}$"))|split(" ")[2]')
      if [[ -n "$schema" ]]; then
        aws glue get-databases | jq -r '.DatabaseList[].Name' > "$scratch/schemas"
        if grep -Fxq "$schema" "$scratch/schemas"; then
          aws glue delete-database --name "$schema"
        fi
      fi
    done < "$report/queries"
  fi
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
  if [[ ${interactive:-false} == true ]]; then
    aws ec2 describe-security-groups --filters "Name=group-name,Values=$name" | jq -r '.SecurityGroups[].GroupId'
  fi
  aws s3api list-buckets | jq -r --arg n "$name" '.Buckets[].Name|select(.==$n+"-data" or .==$n+"-results" or .==$n+"-truth" or .==$n+"-site")'
  aws ecr describe-repositories | jq -r --arg n "$name" '.repositories[]|select(.repositoryName==$n)|.repositoryArn'
  aws athena list-work-groups | jq -r --arg n "$name" '.WorkGroups[].Name|select(.==$n)'
  aws glue get-databases | jq -r --arg n "$database" '.DatabaseList[].Name|select(.==$n or test("^"+$n+"_[0-9a-f]{32}$"))'
  aws logs describe-log-groups --log-group-name-prefix "/aws/batch/$name" |
    jq -r --arg n "/aws/batch/$name" '.logGroups[]|select(.logGroupName==$n)|.arn'
  aws batch describe-job-queues | jq -r --arg n "$name" '.jobQueues[]|select(.jobQueueName==$n)|.jobQueueArn'
  aws batch describe-compute-environments |
    jq -r --arg n "$name" '.computeEnvironments[]|select(.computeEnvironmentName==$n)|.computeEnvironmentArn'
  aws batch describe-job-definitions --job-definition-name "$name" --status ACTIVE | jq -r '.jobDefinitions[].jobDefinitionArn'
  aws iam list-roles | jq -r --arg n "$name" '.Roles[]|select(.RoleName|startswith($n+"-"))|.Arn'
  aws lambda list-functions | jq -r --arg n "$name-" '.Functions[]|select(.FunctionName|startswith($n))|.FunctionArn'
  aws logs describe-log-groups --log-group-name-prefix "/aws/lambda/$name-" | jq -r '.logGroups[].arn'
  aws scheduler list-schedules --group-name default --name-prefix "$name" | jq -r --arg n "$name" '.Schedules[]|select(.Name==$n)|.Arn'
  aws stepfunctions list-state-machines | jq -r --arg n "$name" '.stateMachines[]|select(.name==$n)|.stateMachineArn'
  aws apigatewayv2 get-apis | jq -r --arg n "$name" '.Items[]?|select(.Name==$n)|.ApiId'
  aws cognito-idp list-user-pools --max-results 60 | jq -r --arg n "$name" '.UserPools[]?|select(.Name==$n)|.Id'
  aws cloudfront list-distributions | jq -r --arg n "$name" '.DistributionList.Items[]?|select(.Comment==$n)|.ARN'
  aws cloudfront list-functions | jq -r --arg n "$name" '.FunctionList.Items[]?|select(.Name==$n)|.Name'
  aws cloudfront list-origin-access-controls | jq -r --arg n "$name" '.OriginAccessControlList.Items[]?|select(.Name==$n)|.Id'
  aws firehose list-delivery-streams | jq -r --arg n "$name" '.DeliveryStreamNames[]|select(.==$n)'
  aws iot list-topic-rules | jq -r --arg n "$database" '.rules[]|select(.ruleName==$n)|.ruleArn'
  aws iot list-things | jq -r --arg n "$name-" '.things[]|select(.thingName|startswith($n))|.thingArn'
  aws iot list-policies | jq -r --arg n "$name-" '.policies[]|select(.policyName|startswith($n))|.policyArn'
  aws sns list-topics | jq -r --arg n "$name" '.Topics[]?|select(.TopicArn|endswith(":"+$n))|.TopicArn'
  aws cloudwatch list-dashboards --dashboard-name-prefix "$name" | jq -r --arg n "$name" '.DashboardEntries[]?|select(.DashboardName==$n)|.DashboardArn'
  aws cloudwatch describe-alarms --alarm-name-prefix "$name-" | jq -r '.MetricAlarms[].AlarmArn'
  while read -r ip; do
    aws ec2 describe-network-interfaces --filters "Name=addresses.private-ip-address,Values=$ip" \
      "Name=subnet-id,Values=$(jq -er .subnet_id <<<"$TF_VAR_network")" | jq -r '.NetworkInterfaces[].NetworkInterfaceId'
  done < "$scratch/ips"
}

cleanup() {
  local expires="" i job
  echo "Cleanup $name in $region. On failure inspect $report and retry make cleanup-aws." >&2
  if [[ $mode != cleanup ]]; then expires=$TF_VAR_expires_at; fi
  tf plan -destroy -input=false -out="$scratch/destroy.tfplan"
  tf show -json "$scratch/destroy.tfplan" | jq -e --arg name "$name" --arg stack "$stack" \
    --arg account "$account" --arg region "$region" --arg backend "$backend" --arg database "$database" \
    --arg expires "$expires" --slurpfile endpoints contracts/v1/endpoints.json -f tests/aws/destroy.jq > "$report/resources.json"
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
  apply_plan destroy "$scratch/destroy.tfplan"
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

apply_plan() {
  local phase=$1 plan=$2
  tf apply -no-color -input=false "$plan" 2>&1 |
    awk -v phase="$phase" -v report="$report/$phase-error.txt" -f tests/aws/diagnostics.awk
}

finish() {
  local code=$?
  trap - EXIT
  trap '' INT TERM HUP
  # A second EXIT trap registered inside EXIT would never run.
  set +e
  ( set -e; cleanup )
  local cleanup_status=$?
  local file
  for file in "$report"/{deploy,destroy}-error.txt; do
    if [[ -s $file ]]; then
      cat "$file" >&2
      echo "Saved summary: $file" >&2
    fi
  done
  rm -rf -- "${scratch:?}" || exit 1
  if ((cleanup_status != 0)); then exit "$cleanup_status"; fi
  exit "$code"
}
