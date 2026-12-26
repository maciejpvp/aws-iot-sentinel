# A fresh state may create ECR, then the bounded application around that exact repository.
def permitted:
  . as $t | [
    "aws_security_group","aws_ecr_repository","aws_s3_bucket","aws_s3_bucket_public_access_block",
    "aws_s3_bucket_lifecycle_configuration","aws_s3_bucket_server_side_encryption_configuration",
    "aws_s3_bucket_policy","aws_s3_object","aws_glue_catalog_database","aws_glue_catalog_table",
    "aws_athena_workgroup","aws_batch_compute_environment","aws_batch_job_queue","aws_batch_job_definition",
    "aws_iam_role","aws_iam_role_policy","aws_cloudwatch_log_group","aws_cloudwatch_metric_alarm",
    "aws_sns_topic","aws_cloudwatch_dashboard","aws_cloudwatch_log_metric_filter",
    "aws_lambda_function","aws_lambda_permission","aws_sfn_state_machine","aws_apigatewayv2_api",
    "aws_apigatewayv2_authorizer","aws_apigatewayv2_stage","aws_apigatewayv2_route","aws_apigatewayv2_integration",
    "aws_cloudfront_distribution","aws_cloudfront_function","aws_cloudfront_origin_access_control",
    "aws_cognito_user_pool","aws_cognito_user_pool_domain","aws_cognito_user_pool_client",
    "aws_cognito_user_group","aws_cognito_resource_server"
  ] + (if $mqtt then ["aws_iot_thing","aws_iot_policy","aws_iot_topic_rule","aws_iot_policy_attachment",
     "aws_iot_thing_principal_attachment","aws_kinesis_firehose_delivery_stream"] else [] end)
  | index($t)!=null;
[.resource_changes[] | select(.mode=="managed")] as $rs |
def oftype($t): [$rs[] | select(.type==$t) | .change.after];
($rs|length)<=160 and
all($rs[]; (.type|permitted) and
  if .type=="aws_ecr_repository" then
    .change.after.name==$name and .change.after.force_delete and
    (if $first then .change.actions==["create"]
     else .change.actions==["no-op"] and .change.before.tags_all.ExpiresAt==$expires end)
  else .change.actions==["create"] end) and
(oftype("aws_ecr_repository")|length)==1 and
if $first then ($rs|length)==1 else
  (oftype("aws_security_group")|length)==(if $backend=="" then 1 else 0 end) and
  all(oftype("aws_security_group")[]; .name==$name and .ingress==[] and
    (.egress|map([.protocol,.from_port,.to_port]))==[["tcp",443,443]]) and
  (oftype("aws_s3_bucket")|map(.bucket)|sort)==[$name+"-data",$name+"-results",$name+"-site",$name+"-truth"] and
  all(oftype("aws_s3_bucket")[]; .force_destroy and .bucket!=$backend) and
  all(oftype("aws_s3_object")[]; .force_destroy and
    (.key|test("^(index[.]html|auth[.]json|licenses[.]md|assets/[a-zA-Z0-9_-]+[.](js|css|woff2|svg|png))$"))) and
  (oftype("aws_batch_compute_environment")|map(.compute_resources[0].max_vcpus))==[1] and
  (oftype("aws_batch_job_definition")|map([.timeout[0].attempt_duration_seconds,.retry_strategy[0].attempts]))==[[900,1]] and
  (oftype("aws_athena_workgroup")|map(.configuration[0].bytes_scanned_cutoff_per_query))==[134217728] and
  (oftype("aws_sfn_state_machine")|map(.type))==["STANDARD"] and
  (oftype("aws_cloudfront_distribution")|map(.retain_on_delete))==[false] and
  (oftype("aws_sns_topic")|map(.name))==[$name] and
  (oftype("aws_cloudwatch_dashboard")|map(.dashboard_name))==[$name] and
  all(oftype("aws_cloudwatch_log_metric_filter")[]; .name==$name+"-published" and .log_group_name=="/aws/lambda/"+$name+"-activate") and
  (oftype("aws_lambda_function")|length)==11 and
  all(oftype("aws_lambda_function")[]; .timeout<=45 and (.memory_size>=128 and .memory_size<=1024) and .skip_destroy==false) and
  (oftype("aws_apigatewayv2_stage")|map(.default_route_settings[0] |
    [.throttling_rate_limit,.throttling_burst_limit,.detailed_metrics_enabled]))==[[10,20,false]] and
  (oftype("aws_apigatewayv2_route")|length)==9 and
  all(oftype("aws_apigatewayv2_route")[]; .authorization_type=="JWT") and
  (oftype("aws_iot_topic_rule")|length)==(if $mqtt then 1 else 0 end)
end
