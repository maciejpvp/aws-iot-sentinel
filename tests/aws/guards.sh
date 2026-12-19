#!/usr/bin/env bash
# No AWS or Terraform client is used here.
set -euo pipefail
for script in tests/aws/*.sh; do bash -n "$script"; done
check() {
  jq -e --arg name iot-dev-123456789012-eu-west-1-test --arg database iot_dev_123456789012_eu_west_1_test \
    --arg stack test --arg account 123456789012 --arg region eu-west-1 --arg expires 2026-03-03T07:00:00Z \
    --arg backend iot-dev-123456789012-eu-west-1-test-truth --slurpfile endpoints contracts/v1/endpoints.json -f tests/aws/destroy.jq >/dev/null
}
plan='{"resource_changes":[{"mode":"managed","type":"aws_s3_bucket","address":"aws_s3_bucket.data",
  "change":{"actions":["delete"],"before":{"bucket":"iot-dev-123456789012-eu-west-1-test-data",
  "force_destroy":true,"tags_all":{"Project":"aws-iot-sentinel","Environment":"dev",
  "StackId":"test","ExpiresAt":"2026-03-03T07:00:00Z"}}}}]}'
check <<<"$plan"
fn=$(jq '.resource_changes[0] |= (.type="aws_lambda_function" | .change.before += {function_name:"iot-dev-123456789012-eu-west-1-test-population",skip_destroy:false})' <<<"$plan")
check <<<"$fn"
if jq '.resource_changes[0].change.before.skip_destroy=true' <<<"$fn" | check 2>/dev/null; then exit 1; fi
for edit in '.type="aws_vpc"' '.change.actions=["create"]' '.change.before.tags_all.StackId="other"' \
  '.change.before.force_destroy=false' '.change.before.bucket="other"' \
  '.change.before.bucket="iot-dev-123456789012-eu-west-1-test-truth"' '.change.before.tags_all.ExpiresAt="another-run"'; do
  bad=$(jq ".resource_changes[0] |= ($edit)" <<<"$plan")
  if check <<<"$bad" 2>/dev/null; then echo "Unsafe destroy accepted: $edit" >&2; exit 1; fi
done
# This guard must fail before invoking any external command.
if PATH=/nonexistent DEV_ACCOUNT_ID=123456789012 DEV_REGION=eu-west-1 DEV_STACK_ID=test \
  DEV_STATE_BUCKET=state DEV_ROLE_ARN=arn:aws:iam::123456789012:role/test DEV_CONFIRM=wrong \
  /bin/bash tests/aws/dev.sh cycle 2>/dev/null; then exit 1; else [[ $? == 2 ]]; fi

# An empty state must not hide an orphan. Similar names are not a match.
source tests/aws/cleanup.sh
name=iot-dev-123456789012-eu-west-1-test
database=iot_dev_123456789012_eu_west_1_test
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
: > "$scratch/ips"
aws() {
  case "$1 $2" in
    "s3api list-buckets") printf '{"Buckets":[{"Name":"%s-data"},{"Name":"%s-data-old"}]}\n' "$name" "$name" ;;
    "ecr describe-repositories") echo '{"repositories":[]}' ;;
    "athena list-work-groups") echo '{"WorkGroups":[]}' ;;
    "glue get-databases") echo '{"DatabaseList":[]}' ;;
    "logs describe-log-groups") echo '{"logGroups":[]}' ;;
    "batch describe-job-queues") echo '{"jobQueues":[]}' ;;
    "batch describe-compute-environments") echo '{"computeEnvironments":[]}' ;;
    "batch describe-job-definitions") echo '{"jobDefinitions":[]}' ;;
    "iam list-roles") echo '{"Roles":[]}' ;;
    "lambda list-functions") echo '{"Functions":[]}' ;;
    "stepfunctions list-state-machines") echo '{"stateMachines":[]}' ;;
    "firehose list-delivery-streams") echo '{"DeliveryStreamNames":[]}' ;;
    "iot list-topic-rules") echo '{"rules":[]}' ;;
    "iot list-things") echo '{"things":[]}' ;;
    "iot list-policies") echo '{"policies":[]}' ;;
    "cloudwatch describe-alarms") echo '{"MetricAlarms":[]}' ;;
    "apigatewayv2 get-apis"|"cognito-idp list-user-pools"|cloudfront\ list-*) echo '{}' ;;
    *) return 1 ;;
  esac
}
remaining > "$scratch/check"
[[ $(cat "$scratch/check") == "$name-data" ]]
