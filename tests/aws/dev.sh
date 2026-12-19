#!/usr/bin/env bash
# Explicit real-AWS entry point. Never invoked by the PR checks.
set -euo pipefail
umask 077
export AWS_DEFAULT_OUTPUT=json AWS_PAGER="" AWS_EC2_METADATA_DISABLED=true AWS_IGNORE_CONFIGURED_ENDPOINT_URLS=true
export AWS_MAX_ATTEMPTS=3 CHECKPOINT_DISABLE=1 TF_IN_AUTOMATION=1
unset TF_LOG TF_LOG_PATH TF_WORKSPACE TF_CLI_ARGS TF_CLI_ARGS_init TF_CLI_ARGS_plan TF_CLI_ARGS_apply
unset TF_CLI_ARGS_show TF_CLI_ARGS_output
mode=${1:-}
case "$mode" in cycle|cleanup) ;; *) exit 2 ;; esac
account=${DEV_ACCOUNT_ID:?set the approved dev account}
region=${DEV_REGION:?set the approved dev region}
stack=${DEV_STACK_ID:?set the dev stack ID}
backend=${DEV_STATE_BUCKET:?select the existing state bucket}
role=${DEV_ROLE_ARN:?select the short-lived dev role}
[[ $account =~ ^[0-9]{12}$ && $region =~ ^[a-z]{2}(-[a-z]+)+-[1-9][0-9]*$ ]]
[[ $stack =~ ^[a-z0-9]+(-[a-z0-9]+)*$ && ${#stack} -le 12 ]]
[[ $role == "arn:aws:iam::$account:role/"* && $backend =~ ^[a-z0-9.-]+$ ]]
[[ ${DEV_CONFIRM:-} == "$mode/$account/$region/$stack" ]] || { echo "Wrong dev confirmation" >&2; exit 2; }
export AWS_REGION="$region" AWS_DEFAULT_REGION="$region"
caller=$(aws sts get-caller-identity --query Arn --output text)
[[ $caller == "arn:aws:sts::$account:assumed-role/${role##*/}/"* ]] || { echo "Wrong dev identity" >&2; exit 1; }

name="iot-dev-$account-$region-$stack"
[[ $backend != "$name-data" && $backend != "$name-results" && $backend != "$name-truth" && $backend != "$name-site" ]] || {
  echo "State bucket overlaps with the dev lake" >&2; exit 1
}
database=$(tr '-' '_' <<<"$name")
parent="$PWD/out/dev/$account/$region/$stack"
mkdir -p "$parent"
report=$(mktemp -d "$parent/$mode.XXXXXXXX")
inventory="$report/inventory.json"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
export TF_DATA_DIR="$scratch/tf"
export TF_VAR_dev_target="{\"account_id\":\"$account\",\"region\":\"$region\"}"
export TF_VAR_stack_id="$stack"
export TF_VAR_network=${DEV_NETWORK_JSON:?supply subnet, security group and IP mode}
export TF_VAR_budget=${DEV_BUDGET_JSON:?supply maximum_usd and estimated_usd}
export TF_VAR_expires_at
TF_VAR_expires_at=$(jq -nr 'now+7200 | todateiso8601')
export TF_VAR_repository_only=true TF_VAR_image_digest=""
tf() { terraform -chdir=infra/envs/dev "$@"; }
# Refuse automatic variable files that could override the approved scope.
for f in infra/envs/dev/{terraform.tfvars,terraform.tfvars.json,*.auto.tfvars,*.auto.tfvars.json}; do
  [[ ! -e "$f" ]] || { echo "Remove auto-loaded variables from dev before running" >&2; exit 1; }
done
aws s3api head-bucket --bucket "$backend" --expected-bucket-owner "$account" >/dev/null
aws s3api get-bucket-location --bucket "$backend" --expected-bucket-owner "$account" |
  jq -e --arg region "$region" '(.LocationConstraint // "us-east-1")==$region' >/dev/null
aws s3api get-bucket-versioning --bucket "$backend" --expected-bucket-owner "$account" | jq -e '.Status=="Enabled"' >/dev/null
tf init -reconfigure -input=false -lockfile=readonly -backend-config="bucket=$backend" \
  -backend-config="region=$region" -backend-config="key=aws-iot-sentinel/dev/$account/$region/$stack/terraform.tfstate" \
  -backend-config="allowed_account_ids=[\"$account\"]"

source tests/aws/cleanup.sh
source tests/aws/smoke.sh

preflight() {
  jq -e '(.maximum_usd|type)=="number" and (.estimated_usd|type)=="number" and
    .estimated_usd>0 and .estimated_usd<=.maximum_usd' <<<"$TF_VAR_budget" >/dev/null
  local subnet sg vpc route mode
  subnet=$(jq -er .subnet_id <<<"$TF_VAR_network")
  sg=$(jq -er .security_group_id <<<"$TF_VAR_network")
  mode=$(jq -er '.assign_public_ip|tostring' <<<"$TF_VAR_network")
  vpc=$(aws ec2 describe-subnets --subnet-ids "$subnet" | jq -er '.Subnets[0] | select(.AvailableIpAddressCount>0) | .VpcId')
  aws ec2 describe-security-groups --group-ids "$sg" | jq -e --arg vpc "$vpc" '
    .SecurityGroups[0] | .VpcId==$vpc and any(.IpPermissionsEgress[];
    .IpProtocol=="-1" or (.IpProtocol=="tcp" and .FromPort<=443 and .ToPort>=443))' >/dev/null
  route=$(aws ec2 describe-route-tables --filters "Name=association.subnet-id,Values=$subnet")
  if [[ $(jq '.RouteTables|length' <<<"$route") == 0 ]]; then
    route=$(aws ec2 describe-route-tables --filters "Name=vpc-id,Values=$vpc" Name=association.main,Values=true)
  fi
  if [[ $mode == true ]]; then
    jq -e 'any(.RouteTables[].Routes[]; .State=="active" and .DestinationCidrBlock=="0.0.0.0/0" and ((.GatewayId//"")|startswith("igw-")))' <<<"$route" >/dev/null
  elif ! jq -e 'any(.RouteTables[].Routes[]; .State=="active" and .DestinationCidrBlock=="0.0.0.0/0" and .NatGatewayId)' <<<"$route" >/dev/null; then
    aws ec2 describe-vpc-endpoints --filters "Name=vpc-id,Values=$vpc" Name=vpc-endpoint-state,Values=available |
      jq -e --arg region "$region" '[.VpcEndpoints[]|.ServiceName] as $services |
        all(["ecr.api","ecr.dkr","s3","logs","glue"][]; . as $s | $services | index("com.amazonaws."+$region+"."+$s)!=null)' >/dev/null
  fi
  aws iam get-role --role-name AWSServiceRoleForBatch >/dev/null
}

deploy() {
  tf plan -input=false -out="$scratch/create.tfplan"
  tf show -json "$scratch/create.tfplan" | jq -e --arg backend "$backend" --arg expires "$TF_VAR_expires_at" '
    any(.resource_changes[]; .type=="aws_ecr_repository" and
      (.change.actions==["create"] or .change.before.tags_all.ExpiresAt==$expires)) and
    all(.resource_changes[]?; (.change.actions | index("delete")==null and index("update")==null)
    and (.type!="aws_s3_bucket" or .change.after.bucket!=$backend))' >/dev/null
  tf apply -input=false "$scratch/create.tfplan"
  tf output -json inventory > "$inventory"
}

if [[ $mode == cleanup ]]; then
  digest=$(tf show -json | jq -r '.values.outputs.inventory.value.image_digest // empty')
  if [[ -n $digest ]]; then
    TF_VAR_image_digest=$digest
    TF_VAR_repository_only=false
  fi
  cleanup
  exit
fi
tf show -json | jq -e '[(.values.root_module // {}) | .. | objects | select(.mode?=="managed")] | length==0' >/dev/null
preflight
docker build --platform linux/amd64 --provenance=false -q -t "sentinel-dev:$stack" .
# Keep the local daemon selected when switching to a private registry config.
if [[ -z ${DOCKER_HOST:-} || -n ${DOCKER_CONTEXT:-} ]]; then
  host=$(docker context inspect --format '{{.Endpoints.docker.Host}}')
  [[ $host == unix://* ]]
  unset DOCKER_CONTEXT
  export DOCKER_HOST="$host"
fi
export DOCKER_CONFIG="$scratch/docker"
mkdir "$DOCKER_CONFIG"
# Arm only after proving this key has no prior stack.
finish() {
  local code=$?
  trap - EXIT INT TERM
  trap 'rm -rf "$scratch"' EXIT
  cleanup
  exit "$code"
}
trap finish EXIT
trap 'exit 1' INT TERM
deploy
repo=$(jq -er .repository "$inventory")
uri=$(jq -er .repository_url "$inventory")
[[ $uri == "$account.dkr.ecr.$region.amazonaws.com/$repo" ]]
# Avoid storing ECR credentials in a shared Docker credential helper.
aws ecr get-login-password | jq -Rs --arg registry "${uri%%/*}" \
  '{auths:{($registry):{auth:(("AWS:"+rtrimstr("\n"))|@base64)}}}' > "$DOCKER_CONFIG/config.json"
docker tag "sentinel-dev:$stack" "$uri:clean"
docker push "$uri:clean"
TF_VAR_image_digest=$(aws ecr describe-images --repository-name "$repo" --image-ids imageTag=clean | jq -er '.imageDetails[0].imageDigest')
TF_VAR_repository_only=false
deploy
smoke
