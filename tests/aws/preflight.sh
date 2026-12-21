#!/usr/bin/env bash
preflight() {
  jq -e '(.maximum_usd|type)=="number" and (.estimated_usd|type)=="number" and
    .estimated_usd>0 and .estimated_usd<=.maximum_usd' <<<"$TF_VAR_budget" >/dev/null
  local subnet sg vpc route public
  subnet=$(jq -er .subnet_id <<<"$TF_VAR_network")
  sg=$(jq -r .security_group_id <<<"$TF_VAR_network")
  public=$(jq -er '.assign_public_ip|tostring' <<<"$TF_VAR_network")
  vpc=$(aws ec2 describe-subnets --subnet-ids "$subnet" | jq -er '.Subnets[0] | select(.AvailableIpAddressCount>0) | .VpcId')
  if [[ $sg == null ]]; then
    [[ ${interactive:-false} == true && $mode == e2e && $public == true ]] || return 1
  else
    aws ec2 describe-security-groups --group-ids "$sg" | jq -e --arg vpc "$vpc" --arg mode "$mode" '
      .SecurityGroups[0] | .VpcId==$vpc and ( ($mode|startswith("e2e")|not) or .IpPermissions==[] ) and any(.IpPermissionsEgress[];
      .IpProtocol=="-1" or (.IpProtocol=="tcp" and .FromPort<=443 and .ToPort>=443))' >/dev/null
  fi
  route=$(aws ec2 describe-route-tables --filters "Name=association.subnet-id,Values=$subnet")
  if [[ $(jq '.RouteTables|length' <<<"$route") == 0 ]]; then
    route=$(aws ec2 describe-route-tables --filters "Name=vpc-id,Values=$vpc" Name=association.main,Values=true)
  fi
  if [[ $public == true ]]; then
    jq -e 'any(.RouteTables[].Routes[]; .State=="active" and .DestinationCidrBlock=="0.0.0.0/0" and ((.GatewayId//"")|startswith("igw-")))' <<<"$route" >/dev/null
  elif ! jq -e 'any(.RouteTables[].Routes[]; .State=="active" and .DestinationCidrBlock=="0.0.0.0/0" and .NatGatewayId)' <<<"$route" >/dev/null; then
    aws ec2 describe-vpc-endpoints --filters "Name=vpc-id,Values=$vpc" Name=vpc-endpoint-state,Values=available |
      jq -e --arg region "$region" '[.VpcEndpoints[]|.ServiceName] as $services |
        all(["ecr.api","ecr.dkr","s3","logs","glue"][]; . as $s | $services | index("com.amazonaws."+$region+"."+$s)!=null)' >/dev/null
  fi
  if [[ ${interactive:-false} != true ]]; then aws iam get-role --role-name AWSServiceRoleForBatch >/dev/null; fi
}
