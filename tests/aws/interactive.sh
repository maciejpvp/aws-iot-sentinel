#!/usr/bin/env bash
# Interactive local runner only. Shared-state runs keep their explicit role checks.
interactive_target() {
  local answer subnet vpc
  region=eu-central-1
  export AWS_REGION="$region" AWS_DEFAULT_REGION="$region"
  backend=""
  caller=$(aws sts get-caller-identity --query Arn --output text)
  [[ $caller =~ ^arn:aws:(iam::([0-9]{12}):user/|sts::([0-9]{12}):assumed-role/).+ ]] ||
    { echo "Use a temporary IAM user or assumed-role session in a dedicated dev account." >&2; return 1; }
  account=${BASH_REMATCH[2]}${BASH_REMATCH[3]}
  aws configure export-credentials --format process | jq -e '(.SessionToken | strings | length)>0' >/dev/null ||
    { echo "Run aws login first. Static keys are not accepted." >&2; return 1; }
  if [[ $mode == cleanup ]]; then
    stack=${DEV_STACK_ID:?supply the original e2e stack ID}
    [[ $stack =~ ^e2e-[a-f0-9]{8}$ ]] || return 1
  else
    stack="e2e-$(openssl rand -hex 4)"
    [[ $stack =~ ^e2e-[a-f0-9]{8}$ ]] || return 1
  fi
  local dir="$PWD/out/dev/$account/$region/$stack"
  if [[ $mode == cleanup ]]; then
    [[ -s "$dir/terraform.tfstate" ]] || { echo "No local state for this account and stack" >&2; return 1; }
    subnet=$(cat "$dir/subnet")
  else
    [[ ! -e $dir ]] || return 1
    vpc=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true |
      jq -er '.Vpcs | select(length==1) | .[0].VpcId') || { echo "No default VPC in Frankfurt" >&2; return 1; }
    subnet=$(aws ec2 describe-subnets --filters "Name=vpc-id,Values=$vpc" Name=default-for-az,Values=true |
      jq -er '[.Subnets[]|select(.State=="available" and .AvailableIpAddressCount>0)] | sort_by(.AvailableIpAddressCount) | last.SubnetId') ||
      { echo "No usable default subnet in Frankfurt" >&2; return 1; }
  fi
  [[ $subnet =~ ^subnet-([a-f0-9]{8}|[a-f0-9]{17})$ ]] || return 1
  DEV_NETWORK_JSON=$(jq -cn --arg id "$subnet" '{subnet_id:$id,security_group_id:null,assign_public_ip:true}')
  DEV_BUDGET_JSON='{"estimated_usd":0.25,"maximum_usd":1}'
  echo "AWS $mode | $caller | $region | $stack | $subnet"
  if [[ $mode == e2e ]]; then
    echo 'Paid dev run. Estimate $0.25, approval threshold $1 (no billing cap).'
    echo 'Temporary HTTPS-only security group. AWS may create a shared Batch service role.'
    echo "Keep $dir for recovery. Retry cleanup with DEV_STACK_ID=$stack make cleanup-aws"
  else
    echo "Destroy this dev stack and its data using $dir/terraform.tfstate"
  fi
  printf 'Type %s to confirm this isolated dev target: ' "$mode/$account/$region/$stack"
  read -r answer
  [[ $answer == "$mode/$account/$region/$stack" ]] || { echo "Cancelled" >&2; return 2; }
}

# Use the same dev files in a private directory, substituting only the backend.
local_backend() {
  local root="$scratch/infra/envs/dev" file
  mkdir -p "$root"
  for file in infra/envs/dev/*.tf; do
    [[ $file == infra/envs/dev/backend.tf ]] || ln -s "$PWD/$file" "$root/"
  done
  ln -s "$PWD/infra/modules" "$scratch/infra/modules"
  ln -s "$PWD/contracts" "$PWD/bin" "$PWD/dashboard" "$scratch/"
  cp infra/envs/dev/.terraform.lock.hcl "$root/"
  printf 'terraform {\n  backend "local" {}\n}\n' > "$root/backend.tf"
  if [[ $mode == e2e ]]; then
    jq -r .subnet_id <<<"$TF_VAR_network" > "$parent/subnet"
  fi
  tf init -reconfigure -input=false -lockfile=readonly -backend-config="path=$parent/terraform.tfstate"
}

# Let the CLI resolve browser sessions even when Terraform lacks login_session support.
local_tf() (
  local credentials
  credentials=$(aws configure export-credentials --format process) || exit 1
  AWS_ACCESS_KEY_ID=$(jq -er .AccessKeyId <<<"$credentials") || exit 1
  AWS_SECRET_ACCESS_KEY=$(jq -er .SecretAccessKey <<<"$credentials") || exit 1
  AWS_SESSION_TOKEN=$(jq -er '.SessionToken|strings|select(length>0)' <<<"$credentials") || exit 1
  export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN
  unset AWS_PROFILE AWS_DEFAULT_PROFILE
  terraform -chdir="$scratch/infra/envs/dev" "$@"
)
