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
schedule=$(jq '.resource_changes[0] |= (.type="aws_scheduler_schedule" | .change.before = {
  name:"iot-dev-123456789012-eu-west-1-test",group_name:"default",
  arn:"arn:aws:scheduler:eu-west-1:123456789012:schedule/default/iot-dev-123456789012-eu-west-1-test",
  target:[{arn:"arn:aws:states:eu-west-1:123456789012:stateMachine:iot-dev-123456789012-eu-west-1-test",
    role_arn:"arn:aws:iam::123456789012:role/iot-dev-123456789012-eu-west-1-test-scheduler"}]})' <<<"$plan")
check <<<"$schedule"
if jq '.resource_changes[0].change.before.target[0].arn="foreign"' <<<"$schedule" | check 2>/dev/null; then exit 1; fi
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
    "scheduler list-schedules") printf '{"Schedules":[{"Name":"%s","Arn":"schedule"},{"Name":"%s-old","Arn":"other"}]}' "$name" "$name" ;;
    "stepfunctions list-state-machines") echo '{"stateMachines":[]}' ;;
    "firehose list-delivery-streams") echo '{"DeliveryStreamNames":[]}' ;;
    "iot list-topic-rules") echo '{"rules":[]}' ;;
    "iot list-things") echo '{"things":[]}' ;;
    "iot list-policies") echo '{"policies":[]}' ;;
    "sns list-topics") printf '{"Topics":[{"TopicArn":"arn:aws:sns:eu-west-1:123456789012:%s"}]}' "$name" ;;
    "cloudwatch list-dashboards") printf '{"DashboardEntries":[{"DashboardName":"%s","DashboardArn":"dashboard"}]}' "$name" ;;
    "cloudwatch describe-alarms") echo '{"MetricAlarms":[]}' ;;
    "apigatewayv2 get-apis"|"cognito-idp list-user-pools"|cloudfront\ list-*) echo '{}' ;;
    *) return 1 ;;
  esac
}
remaining > "$scratch/check"
diff -u <(printf '%s\n' "$name-data" schedule "arn:aws:sns:eu-west-1:123456789012:$name" dashboard) "$scratch/check"

source tests/aws/e2e.sh
# Check the MQTT result from the same execution without calling AWS.
(
  report=$scratch
  region=eu-central-1 account=123456789012 stack=e2e-demo data=demo machine=test
  echo '{"measured_ms":1767600000000}' > "$scratch/probe"
  aws() {
    case "$1 $2" in
      "stepfunctions start-execution") echo "{\"executionArn\":\"arn:aws:states:$region:$account:execution:$name:mqtt-$stack\"}" ;;
      "stepfunctions describe-execution")
        if [[ $4 == *:mqtt-* && ${5:-} == --query ]]; then echo SUCCEEDED
        else jq -cn '{output:("work/"+("a"*32)+"/published/mqtt/"+("b"*64)+"/"|tojson)}'; fi ;;
      *) return 1 ;;
    esac
  }
  timeout() {
    [[ $7 == "s3://demo/work/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/sql/hourly/" ]] || return 1
    mkdir "$8"
    jq -cn --slurpfile probe "$scratch/probe" '{hour_ms:(($probe[0].measured_ms/3600000|floor)*3600000),unique_phones:1,device_minutes:1,observed_phones_in_area:1}' |
      gzip > "$8/part"
  }
  mqtt_analysis >/dev/null
  [[ -s "$report/mqtt" ]]
)
source tests/aws/preflight.sh
region=eu-central-1
stack=e2e-demo
mode=e2e
TF_VAR_network='{"assign_public_ip":true,"subnet_id":"subnet-test","security_group_id":"sg-test"}'
TF_VAR_budget='{"estimated_usd":0.25,"maximum_usd":1}'
e2e_limits
if TF_VAR_budget='{"estimated_usd":0.25,"maximum_usd":10}' e2e_limits; then exit 1; fi
if TF_VAR_network='{"assign_public_ip":false}' e2e_limits; then exit 1; fi
aws() {
  case "$1 $2" in
    "ec2 describe-subnets") echo '{"Subnets":[{"AvailableIpAddressCount":1,"VpcId":"vpc-test"}]}' ;;
    "ec2 describe-security-groups") printf '{"SecurityGroups":[{"VpcId":"vpc-test","IpPermissionsEgress":[{"IpProtocol":"-1"}],"IpPermissions":%s}]}' "$ingress" ;;
    "ec2 describe-route-tables") echo '{"RouteTables":[{"Routes":[{"State":"active","DestinationCidrBlock":"0.0.0.0/0","GatewayId":"igw-test"}]}]}' ;;
    "iam get-role") return 0 ;;
    "stepfunctions describe-execution") echo x >> "$scratch/polls"; echo "$outcome" ;;
    *) return 1 ;;
  esac
}
ingress='[]'
preflight
ingress='[{}]'
set +e
(set -e; preflight)
result=$?
set -e
[[ $result != 0 ]]

sleep() { :; }
outcome=SUCCEEDED
wait_release fake
outcome=FAILED
if wait_release fake 2>/dev/null; then exit 1; fi
[[ $(wc -l < "$scratch/polls") == 2 ]]
outcome=RUNNING
if wait_release fake 2>/dev/null; then exit 1; fi
[[ $(wc -l < "$scratch/polls") == 182 ]]

# A failed step must clean up exactly once and keep its failure status.
outer=$scratch
report=$outer
tf() {
  echo "Error: creating Lambda Function (private-name): operation error Lambda: CreateFunction, StatusCode: 400, RequestID: private-id, InvalidParameterValueException: MemorySize must be smaller" >&2
  echo '  with module.api.aws_lambda_function.fn,' >&2
  echo "Error: AccessDenied: private-token" >&2
  return 17
}
set +e
apply_plan deploy fake > "$outer/live"
result=$?
set -e
[[ $result == 17 ]]
grep -q private-id "$outer/live"
grep -q 'Lambda: CreateFunction' "$report/deploy-error.txt"
grep -q 'InvalidParameterValueException' "$report/deploy-error.txt"
grep -q 'Lambda memory size' "$report/deploy-error.txt"
if grep -Eq 'private|AccessDenied' "$report/deploy-error.txt"; then exit 1; fi
set +e
(
  set -e
  scratch="$outer/work"
  mkdir "$scratch"
  cleanup() { echo cleanup >> "$outer/log"; }
  trap finish EXIT
  exit 17
) 2>"$outer/replay"
result=$?
set -e
[[ $result == 17 && $(cat "$outer/log") == cleanup && ! -e "$outer/work" ]]
grep -q 'InvalidParameterValueException' "$outer/replay"
report="$outer/empty"
set +e
(
  set -e
  scratch="$outer/work"
  mkdir "$scratch"
  cleanup() { return 23; }
  trap finish EXIT
  exit 0
)
result=$?
set -e
[[ $result == 23 && ! -e "$outer/work" ]]

initial='{"resource_changes":[{"mode":"managed","type":"aws_ecr_repository","change":{"actions":["create"],"after":{"name":"demo","force_delete":true}}}]}'
create() {
  jq -e --arg name demo --arg backend state --arg expires x --argjson first true --argjson mqtt false -f tests/aws/create.jq >/dev/null
}
create <<<"$initial"
for edit in '.type="aws_nat_gateway"' '.change.actions=["update"]' '.change.after.force_delete=false' '.change.after.name="other"'; do
  if jq ".resource_changes[0] |= ($edit)" <<<"$initial" | create; then exit 1; fi
done

# Browser login discovery, explicit approval and recovery without a real AWS CLI.
source tests/aws/interactive.sh
(
  cd "$outer"
  mode=e2e
  openssl() { echo abcdef12; }
  identity=arn:aws:iam::123456789012:user/dev
  session='{"SessionToken":"temporary"}'
  aws() {
    case "$1 $2" in
      "sts get-caller-identity") echo "$identity" ;;
      "configure export-credentials") echo "$session" ;;
      "ec2 describe-vpcs") echo '{"Vpcs":[{"VpcId":"vpc-12345678"}]}' ;;
      "ec2 describe-subnets") echo '{"Subnets":[{"SubnetId":"subnet-12345678","AvailableIpAddressCount":5,"State":"available"}]}' ;;
      *) return 1 ;;
    esac
  }
  target=123456789012/eu-central-1/e2e-abcdef12
  if interactive_target <<<no >/dev/null 2>&1; then exit 1; fi
  if session='{}' interactive_target <<<"e2e/$target" >/dev/null 2>&1; then exit 1; fi
  if identity=arn:aws:iam::123456789012:root interactive_target <<<"e2e/$target" >/dev/null 2>&1; then exit 1; fi
  interactive_target <<<"e2e/$target" >/dev/null
  [[ $account/$region/$stack == "$target" && -z $backend ]]
  jq -e '.security_group_id==null and .assign_public_ip and .subnet_id=="subnet-12345678"' <<<"$DEV_NETWORK_JSON" >/dev/null
  mode=cleanup
  DEV_STACK_ID=$stack
  if interactive_target <<<"cleanup/$target" >/dev/null 2>&1; then exit 1; fi
  mkdir -p "out/dev/$target"
  echo '{}' > "out/dev/$target/terraform.tfstate"
  echo subnet-12345678 > "out/dev/$target/subnet"
  interactive_target <<<"cleanup/$target" >/dev/null
)
