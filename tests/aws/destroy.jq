# Only accept the refreshed, saved destroy plan for this exact stack.
def tagged:
  .tags_all.Project=="aws-iot-sentinel" and .tags_all.Environment=="dev" and
  .tags_all.StackId==$stack and (.tags_all.ExpiresAt|length)>0 and
  ($expires=="" or .tags_all.ExpiresAt==$expires);
def bucket:
  .bucket!=$backend and (.bucket==$name+"-data" or .bucket==$name+"-results" or .bucket==$name+"-truth");
def role: .==$name+"-task" or .==$name+"-execution";
def owned($type):
  (.region // $region)==$region and
  if $type=="aws_s3_bucket" then tagged and bucket and .force_destroy
  elif (["aws_s3_bucket_public_access_block","aws_s3_bucket_lifecycle_configuration",
         "aws_s3_bucket_server_side_encryption_configuration","aws_s3_bucket_policy"]|index($type)) then bucket
  elif $type=="aws_iam_role_policy" then (.role|role) and (.name=="clean" or .name=="pull-and-log")
  elif $type=="aws_glue_catalog_table" then .catalog_id==$account and .database_name==$database and .name=="positions"
  else tagged and
    if $type=="aws_glue_catalog_database" then .catalog_id==$account and .name==$database
    elif $type=="aws_iam_role" then (.name|role) and .force_detach_policies
    elif $type=="aws_cloudwatch_log_group" then .name=="/aws/batch/"+$name and .skip_destroy==false
    elif $type=="aws_ecr_repository" then .name==$name and .force_delete
    elif $type=="aws_athena_workgroup" then .name==$name and .force_destroy
    elif (["aws_batch_compute_environment","aws_batch_job_queue","aws_batch_job_definition"]|index($type)) then .name==$name
    else false end
  end;

[.resource_changes[]? | select(.mode=="managed") |
  .type as $type |
  if .change.actions==["delete"] and (.change.before|owned($type))
  then {address,type,id:.change.before.id,arn:.change.before.arn,bucket:.change.before.bucket}
  else error("Unsafe destroy target: "+.address) end]
