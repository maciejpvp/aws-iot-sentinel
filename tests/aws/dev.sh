#!/usr/bin/env bash
# Explicit real-AWS entry point. Never invoked by the PR checks.
set +x
set -euo pipefail
umask 077
export AWS_DEFAULT_OUTPUT=json AWS_PAGER="" AWS_EC2_METADATA_DISABLED=true AWS_IGNORE_CONFIGURED_ENDPOINT_URLS=true
export AWS_MAX_ATTEMPTS=3 CHECKPOINT_DISABLE=1 TF_IN_AUTOMATION=1
unset TF_WORKSPACE TF_VAR_schedule_minutes
mode=${1:-}
case "$mode" in cycle|e2e|e2e-mqtt|cleanup) ;; *) exit 2 ;; esac
# Never inherit optional services, CLI overrides or test endpoints from another run.
export TF_VAR_device_certificates='{}' TF_VAR_application=false TF_VAR_e2e=false
for key in ${!AWS_ENDPOINT_URL@} ${!TF_CLI_ARGS@} ${!TF_LOG@}; do unset "$key"; done
unset TF_CLI_CONFIG_FILE AWS_CA_BUNDLE
aws() { command aws --cli-connect-timeout 8 --cli-read-timeout 30 "$@"; }
source tests/aws/e2e.sh
interactive=false
if [[ -z ${DEV_ACCOUNT_ID+x}${DEV_REGION+x}${DEV_STATE_BUCKET+x}${DEV_ROLE_ARN+x}${DEV_NETWORK_JSON+x}${DEV_BUDGET_JSON+x}${DEV_CONFIRM+x} ]] &&
   { [[ $mode == e2e && -z ${DEV_STACK_ID+x} ]] || [[ $mode == cleanup && ${DEV_STACK_ID:-} == e2e-* ]]; }; then
  [[ -t 0 ]] || { echo "Interactive AWS dev runs require a terminal" >&2; exit 2; }
  interactive=true
  source tests/aws/interactive.sh
  interactive_target
else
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
fi
export TF_VAR_network=${DEV_NETWORK_JSON:?supply subnet, security group and IP mode}
export TF_VAR_budget=${DEV_BUDGET_JSON:?supply maximum_usd and estimated_usd}
if [[ $mode == e2e* ]]; then e2e_limits; fi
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
export TF_VAR_expires_at
TF_VAR_expires_at=$(jq -nr 'now+7200 | todateiso8601')
export TF_VAR_repository_only=true TF_VAR_image_digest=""
tf() { terraform -chdir=infra/envs/dev "$@"; }
# Refuse automatic variable files that could override the approved scope.
for f in infra/envs/dev/{terraform.tfvars,terraform.tfvars.json,*.auto.tfvars,*.auto.tfvars.json}; do
  [[ ! -e "$f" ]] || { echo "Remove auto-loaded variables from dev before running" >&2; exit 1; }
done
if $interactive; then
  tf() { local_tf "$@"; }
  local_backend
else
  aws s3api head-bucket --bucket "$backend" --expected-bucket-owner "$account" >/dev/null
  aws s3api get-bucket-location --bucket "$backend" --expected-bucket-owner "$account" |
    jq -e --arg region "$region" '(.LocationConstraint // "us-east-1")==$region' >/dev/null
  aws s3api get-bucket-versioning --bucket "$backend" --expected-bucket-owner "$account" | jq -e '.Status=="Enabled"' >/dev/null
  tf init -reconfigure -input=false -lockfile=readonly -backend-config="bucket=$backend" \
    -backend-config="region=$region" -backend-config="key=aws-iot-sentinel/dev/$account/$region/$stack/terraform.tfstate" \
    -backend-config="allowed_account_ids=[\"$account\"]"
fi

source tests/aws/cleanup.sh
source tests/aws/smoke.sh

source tests/aws/preflight.sh

deploy() {
  tf plan -input=false -out="$scratch/create.tfplan"
  if [[ $mode == e2e* ]]; then
    local mqtt=false
    if [[ $mode == e2e-mqtt ]]; then mqtt=true; fi
    tf show -json "$scratch/create.tfplan" | jq -e --arg name "$name" --arg expires "$TF_VAR_expires_at" \
      --arg backend "$backend" --argjson first "$TF_VAR_repository_only" --argjson mqtt "$mqtt" \
      -f tests/aws/create.jq >/dev/null || { echo "Unexpected E2E plan" >&2; return 1; }
  fi
  tf show -json "$scratch/create.tfplan" | jq -e --arg backend "$backend" --arg expires "$TF_VAR_expires_at" '
    any(.resource_changes[]; .type=="aws_ecr_repository" and
      (.change.actions==["create"] or .change.before.tags_all.ExpiresAt==$expires)) and
    all(.resource_changes[]?; (.change.actions | index("delete")==null and index("update")==null)
    and (.type!="aws_s3_bucket" or .change.after.bucket!=$backend))' >/dev/null
  if [[ $TF_VAR_repository_only == true ]]; then
    trap finish EXIT
    trap 'exit 1' INT TERM HUP
  fi
  apply_plan deploy "$scratch/create.tfplan"
  tf output -json inventory > "$inventory"
}

if [[ $mode == cleanup ]]; then
  digest=$(tf show -json | jq -r '.values.outputs.inventory.value.image_digest // empty')
  if [[ -n $digest ]]; then
    TF_VAR_image_digest=$digest
    TF_VAR_repository_only=false
    if $interactive; then TF_VAR_application=true; TF_VAR_e2e=true; fi
  fi
  cleanup
  exit
fi
tf show -json | jq -e '[(.values.root_module // {}) | .. | objects | select(.mode?=="managed")] | length==0' >/dev/null
preflight
if [[ $mode == e2e* ]]; then
  prepare_e2e
  : > "$scratch/ips"
  remaining > "$report/before"
  [[ ! -s "$report/before" ]] || { echo "Stack name already in use" >&2; exit 1; }
fi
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
deploy
repo=$(jq -er .repository "$inventory")
uri=$(jq -er .repository_url "$inventory")
[[ $uri == "$account.dkr.ecr.$region.amazonaws.com/$repo" ]]
# Avoid storing ECR credentials in a shared Docker credential helper.
aws ecr get-login-password | jq -Rs --arg registry "${uri%%/*}" \
  '{auths:{($registry):{auth:(("AWS:"+rtrimstr("\n"))|@base64)}}}' > "$DOCKER_CONFIG/config.json"
docker tag "sentinel-dev:$stack" "$uri:clean"
if [[ $mode == e2e* ]]; then timeout 300 docker push "$uri:clean"; else docker push "$uri:clean"; fi
TF_VAR_image_digest=$(aws ecr describe-images --repository-name "$repo" --image-ids imageTag=clean | jq -er '.imageDetails[0].imageDigest')
TF_VAR_repository_only=false
if [[ $mode == e2e* ]]; then
  TF_VAR_application=true
  TF_VAR_e2e=true
fi
deploy
if [[ $mode == e2e* ]]; then e2e; else smoke; fi
