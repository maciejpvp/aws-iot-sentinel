#!/usr/bin/env bash
# Sourced by dev.sh after the explicit account/role/stack confirmation.
e2e_limits() {
  [[ $region == eu-central-1 && $stack == e2e-* ]] || { echo "Use a fresh e2e-* stack in Frankfurt" >&2; return 1; }
  jq -e '.assign_public_ip==true' <<<"$TF_VAR_network" >/dev/null || return 1
  jq -e '(.estimated_usd|type)=="number" and (.maximum_usd|type)=="number" and .estimated_usd >= 0.25 and .estimated_usd <= .maximum_usd and .maximum_usd <= 1' <<<"$TF_VAR_budget" >/dev/null
}

prepare_e2e() {
  local seed
  command -v timeout >/dev/null
  command -v openssl >/dev/null
  make lambda test-dashboard
  npm --prefix tests/aws/browser ci --ignore-scripts --no-audit --no-fund
  if $interactive; then tests/aws/browser/node_modules/.bin/playwright-core install chromium --only-shell; fi
  timeout 45 env -u DEBUG -u PWDEBUG node tests/aws/browser/check.mjs preflight
  seed=$(go run ./cmd/seed -preset e2e -output "$scratch/input")
  [[ $seed == "people=25 days=7 objects=759 input_sha256="* ]]
  pin=${seed##*input_sha256=}
  [[ $pin =~ ^[a-f0-9]{64}$ ]]
  [[ $(du -sk "$scratch/input" | cut -f1) -le 49152 ]]
  if [[ $mode == e2e-mqtt ]]; then
    command -v mosquitto_pub >/dev/null
    local cert=${DEV_MQTT_CERT_ARN:?dedicated dev certificate required}
    [[ $cert =~ ^arn:aws:iot:$region:$account:cert/[0-9a-f]{64}$ && -r ${DEV_MQTT_CERT:?} && -r ${DEV_MQTT_KEY:?} && -r ${DEV_MQTT_CA:?} ]]
    aws iot describe-certificate --certificate-id "${cert##*/}" |
      jq -e --arg arn "$cert" '.certificateDescription|.status=="ACTIVE" and .certificateArn==$arn' >/dev/null
    local fingerprint
    fingerprint=$(aws iot describe-certificate --certificate-id "${cert##*/}" --query certificateDescription.certificatePem --output text |
      openssl x509 -noout -fingerprint -sha256)
    [[ -n $fingerprint && $fingerprint == "$(openssl x509 -in "$DEV_MQTT_CERT" -noout -fingerprint -sha256)" ]]
    aws iot list-attached-policies --target "$cert" | jq -e '.policies==[]' >/dev/null
    aws iot list-principal-things --principal "$cert" | jq -e '.things==[]' >/dev/null
    TF_VAR_device_certificates=$(jq -cn --arg cert "$cert" --arg id "$stack" '{($id):$cert}')
  fi
}

mqtt_probe() {
  local endpoint key i
  endpoint=$(aws iot describe-endpoint --endpoint-type iot:Data-ATS | jq -er .endpointAddress)
  [[ $endpoint =~ ^[a-z0-9]+-ats\.iot\.eu-central-1\.amazonaws\.com$ ]]
  jq -cn --arg id "$stack" '{phone_id:$id,measured_ms:((now|floor)*1000),lat_deg:40.75,lon_deg:-73.98,accuracy_m:5}' > "$scratch/probe"
  timeout 20 env -i HOME="$scratch" PATH="$PATH" mosquitto_pub -h "$endpoint" -p 8883 --cafile "$DEV_MQTT_CA" --cert "$DEV_MQTT_CERT" \
    --key "$DEV_MQTT_KEY" -i "$stack" -t "phones/$stack/positions" -q 1 -s < "$scratch/probe"
  for ((i=0;i<42;i++)); do
    key=$(aws s3api list-objects-v2 --expected-bucket-owner "$account" --bucket "$data" \
      --prefix raw/positions/v1/ | jq -r '[.Contents[]?.Key|select(contains("/mqtt/"))][0] // empty')
    if [[ -n $key ]]; then
      aws s3api get-object --expected-bucket-owner "$account" --bucket "$data" --key "$key" "$scratch/delivery" >/dev/null
      jq -se --slurpfile probe "$scratch/probe" '. == $probe' "$scratch/delivery" >/dev/null
      [[ $(wc -l < "$scratch/delivery") == 1 ]]
      echo "MQTT delivery verified"
      mqtt_analysis
      return 0
    fi
    sleep 10
  done
  echo "Firehose delivery timed out" >&2
  return 1
}

mqtt_analysis() {
  local execution prefix input
  input=$(jq -cn '{freeze:{cutoff:(now|todateiso8601)},activate:false}')
  execution=$(aws stepfunctions start-execution --state-machine-arn "$machine" --name "mqtt-$stack" --input "$input" | jq -er .executionArn)
  [[ $execution == "arn:aws:states:$region:$account:execution:$name:mqtt-$stack" ]]
  echo "$execution" > "$report/mqtt-execution"
  wait_release "$execution"
  prefix=$(aws stepfunctions describe-execution --execution-arn "$execution" |
    jq -er '.output|fromjson|capture("^(?<work>work/[a-f0-9]{32})/published/mqtt/[a-f0-9]{64}/$").work')
  timeout 60 aws s3 cp --recursive --only-show-errors "s3://$data/$prefix/sql/hourly/" "$scratch/hourly/"
  gzip -dc "$scratch/hourly/"* | jq -se --slurpfile probe "$scratch/probe" '
    length==1 and .[0].unique_phones==1 and .[0].device_minutes==1 and
    .[0].observed_phones_in_area==1 and .[0].hour_ms==(($probe[0].measured_ms/3600000|floor)*3600000)' >/dev/null
  echo "MQTT hourly analysis verified" | tee "$report/mqtt"
}

wait_release() {
  local execution=$1 status i deadline=$((SECONDS+1800))
  for ((i=0;i<180 && SECONDS<deadline;i++)); do
    status=$(aws stepfunctions describe-execution --execution-arn "$execution" --query status --output text)
    case "$status" in
      SUCCEEDED) return 0 ;;
      RUNNING) sleep 10 ;;
      *) echo "Release stopped: $status" >&2; return 1 ;;
    esac
  done
  echo "Release timed out" >&2
  return 1
}

e2e() {
  local data machine domain pool execution
  data=$(jq -er .buckets.data "$inventory")
  tf output -json application > "$report/application.json"
  machine=$(jq -er .workflow "$report/application.json")
  domain=$(jq -er .domain "$report/application.json")
  pool=$(jq -er .pool "$report/application.json")
  [[ $data == "$name-data" && $machine == "arn:aws:states:$region:$account:stateMachine:$name" ]]
  [[ $domain =~ ^d[a-z0-9]+\.cloudfront\.net$ && $pool =~ ^eu-central-1_[A-Za-z0-9]+$ ]]
  if [[ $mode == e2e-mqtt ]]; then mqtt_probe; fi
  aws s3api head-bucket --bucket "$data" --expected-bucket-owner "$account" >/dev/null
  timeout 300 aws s3 cp --recursive --only-show-errors --no-follow-symlinks \
    "$scratch/input/" "s3://$data/"
  execution=$(aws stepfunctions start-execution --state-machine-arn "$machine" --name "release-$stack" \
    --input '{"job":"control/nyc/clean-job.json","activate":true,"expected":""}' | jq -er .executionArn)
  [[ $execution == "arn:aws:states:$region:$account:execution:$name:release-$stack" ]]
  echo "$execution" > "$report/execution"
  wait_release "$execution"
  aws s3api get-object --bucket "$data" --expected-bucket-owner "$account" --key published/active.json "$report/active.json" >/dev/null
  jq -e '.schema_version==3 and (.prefix|test("^work/[a-f0-9]{32}/published/nyc/v01/$"))' "$report/active.json" >/dev/null
  aws cognito-idp admin-create-user --user-pool-id "$pool" --username sentinel-test --message-action SUPPRESS >/dev/null
  aws cognito-idp admin-add-user-to-group --user-pool-id "$pool" --username sentinel-test --group-name devices
  openssl rand -hex 24 | jq -R --arg pool "$pool" '{UserPoolId:$pool,Username:"sentinel-test",Password:("Aa1!"+.),Permanent:true}' > "$scratch/password.json"
  aws cognito-idp admin-set-user-password --cli-input-json "file://$scratch/password.json"
  echo "Testing https://$domain with a temporary Cognito user"
  local result=0
  timeout 150 env -u DEBUG -u PWDEBUG node tests/aws/browser/check.mjs "$domain" "$name.auth.$region.amazoncognito.com" "$pin" < "$scratch/password.json" || result=$?
  aws cognito-idp admin-delete-user --user-pool-id "$pool" --username sentinel-test
  ((result == 0))
  echo "Authenticated dashboard verified" | tee "$report/dashboard"
}
