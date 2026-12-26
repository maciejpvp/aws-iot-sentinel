# Only accept the refreshed, saved destroy plan for this exact stack.
def tagged:
  .tags_all.Project=="aws-iot-sentinel" and .tags_all.Environment=="dev" and
  .tags_all.StackId==$stack and (.tags_all.ExpiresAt|length)>0 and
  ($expires=="" or .tags_all.ExpiresAt==$expires);
def bucket:
  .bucket!=$backend and (.bucket==$name+"-data" or .bucket==$name+"-results" or .bucket==$name+"-truth" or .bucket==$name+"-site");
def function_name:  . as $fn | any(($endpoints[0]|keys)+["activate","prepare"]|.[]; $fn==$name+"-"+.);
def role: function_name or test("^"+$name+"-(task|execution|workflow|scheduler|firehose|iot)$");
def device: test("^"+$name+"-[A-Za-z0-9_-]{1,64}$");
def cert: test("^arn:aws:iot:"+$region+":"+$account+":cert/[a-f0-9]{64}$");
def children($changes;$type): [$changes[] | select(.type==$type) | .change.before | select(tagged and .name==$name) | .id | strings];
def owned($type;$changes):
  (.region // $region)==$region and
  if $type=="aws_security_group" then $backend=="" and tagged and .name==$name and ($stack|startswith("e2e-"))
  elif $type=="aws_s3_bucket" then tagged and bucket and .force_destroy
  elif (["aws_s3_bucket_public_access_block","aws_s3_bucket_lifecycle_configuration",
         "aws_s3_bucket_server_side_encryption_configuration","aws_s3_bucket_policy"]|index($type)) then bucket
  elif $type=="aws_scheduler_schedule" then .name==$name and .group_name=="default" and
    .arn=="arn:aws:scheduler:"+$region+":"+$account+":schedule/default/"+$name and
    .target[0].arn=="arn:aws:states:"+$region+":"+$account+":stateMachine:"+$name and
    .target[0].role_arn=="arn:aws:iam::"+$account+":role/"+$name+"-scheduler"
  elif $type=="aws_iam_role_policy" then (.role|role) and (.name=="analytics" or .name=="clean" or .name=="pull-and-log" or .name=="invoke" or .name=="delivery" or .name=="workflow")
  elif $type=="aws_s3_object" then bucket and .bucket==$name+"-site" and .force_destroy
  elif $type=="aws_lambda_permission" then (.function_name|function_name) and .principal=="apigateway.amazonaws.com"
  elif $type=="aws_cloudfront_origin_access_control" then .name==$name and .origin_access_control_origin_type=="s3"
  elif $type=="aws_iot_thing" then (.name|device) and .attributes.stack_id==$stack
  elif $type=="aws_iot_policy_attachment" then (.policy|device) and (.target|cert)
  elif $type=="aws_iot_thing_principal_attachment" then (.thing|device) and (.principal|cert)
  elif (["aws_apigatewayv2_stage","aws_apigatewayv2_integration","aws_apigatewayv2_authorizer","aws_apigatewayv2_route"]|index($type)) then
    .api_id as $id | (children($changes;"aws_apigatewayv2_api")|index($id)!=null)
  elif (["aws_cognito_user_pool_domain","aws_cognito_user_pool_client","aws_cognito_resource_server","aws_cognito_user_group"]|index($type)) then
    .user_pool_id as $id | (children($changes;"aws_cognito_user_pool")|index($id)!=null)
  elif $type=="aws_glue_catalog_table" then .catalog_id==$account and .database_name==$database and .name=="positions"
  elif $type=="aws_cloudwatch_dashboard" then .dashboard_name==$name and .dashboard_arn=="arn:aws:cloudwatch::"+$account+":dashboard/"+$name
  elif $type=="aws_cloudwatch_log_metric_filter" then .name==$name+"-published" and .log_group_name=="/aws/lambda/"+$name+"-activate"
  else tagged and
    if $type=="aws_glue_catalog_database" then .catalog_id==$account and .name==$database
    elif $type=="aws_iam_role" then (.name|role) and .force_detach_policies
    elif $type=="aws_cloudwatch_log_group" then (.name=="/aws/batch/"+$name or (.name|startswith("/aws/lambda/") and (ltrimstr("/aws/lambda/")|function_name))) and .skip_destroy==false and .deletion_protection_enabled!=true
    elif $type=="aws_lambda_function" then (.function_name|function_name) and .skip_destroy==false
    elif $type=="aws_cloudfront_distribution" then .comment==$name and .retain_on_delete==false
    elif $type=="aws_cognito_user_pool" then .name==$name and .deletion_protection=="INACTIVE"
    elif $type=="aws_iot_topic_rule" then .name==$database
    elif $type=="aws_iot_policy" then (.name|device)
    elif $type=="aws_sns_topic" then .name==$name and .arn=="arn:aws:sns:"+$region+":"+$account+":"+$name
    elif $type=="aws_cloudwatch_metric_alarm" then (.alarm_name|test("^"+$name+"-(workflow|timeout|missing|Failure|DeliveryToS3[.]DataFreshness)$"))
    elif $type=="aws_ecr_repository" then .name==$name and .force_delete
    elif $type=="aws_athena_workgroup" then .name==$name and .force_destroy
    elif (["aws_kinesis_firehose_delivery_stream","aws_cloudfront_function","aws_sfn_state_machine","aws_apigatewayv2_api","aws_batch_compute_environment","aws_batch_job_queue","aws_batch_job_definition"]|index($type)) then .name==$name
    else false end
  end;

.resource_changes as $changes |
[.resource_changes[]? | select(.mode=="managed") |
  .type as $type |
  if .change.actions==["delete"] and (.change.before|owned($type;$changes))
  then {address,type,id:.change.before.id,arn:.change.before.arn,bucket:.change.before.bucket}
  else error("Unsafe destroy target: "+.address) end]
