mock_provider "aws" {}

run "private_ephemeral_lake" {
  command = plan
  module { source = "../../modules/lake" }
  variables {
    scan_limit_bytes = 10485760
    account_id       = "123456789012"
    name             = "iot-dev-123456789012-eu-central-1-test"
  }
  assert {
    condition = length(distinct(values(output.buckets))) == 3 && alltrue([for k, b in aws_s3_bucket.lake :
      b.force_destroy && !b.object_lock_enabled &&
      aws_s3_bucket_public_access_block.lake[k].block_public_acls &&
      aws_s3_bucket_public_access_block.lake[k].block_public_policy &&
      aws_s3_bucket_public_access_block.lake[k].ignore_public_acls &&
      aws_s3_bucket_public_access_block.lake[k].restrict_public_buckets &&
      one(aws_s3_bucket_server_side_encryption_configuration.lake[k].rule).apply_server_side_encryption_by_default[0].sse_algorithm == "AES256" &&
      one(aws_s3_bucket_lifecycle_configuration.lake[k].rule).expiration[0].days == 2 &&
      one(aws_s3_bucket_lifecycle_configuration.lake[k].rule).abort_incomplete_multipart_upload[0].days_after_initiation == 1
    ])
    error_message = "All three buckets must be separate, encrypted, private and removable."
  }
  assert {
    condition = (
      aws_athena_workgroup.dev.force_destroy &&
      aws_athena_workgroup.dev.configuration[0].enforce_workgroup_configuration &&
      aws_athena_workgroup.dev.configuration[0].bytes_scanned_cutoff_per_query == 10485760 &&
      aws_athena_workgroup.dev.configuration[0].result_configuration[0].output_location == "s3://${output.buckets.results}/queries/"
    )
    error_message = "Require an isolated Athena output and a scan limit."
  }
  assert {
    condition = (
      aws_glue_catalog_table.positions.storage_descriptor[0].location == "s3://${output.buckets.data}/clean/positions/v1/" &&
      [for p in aws_glue_catalog_table.positions.partition_keys : p.name] == ["run_id", "release_id", "event_date"] &&
      [for c in aws_glue_catalog_table.positions.storage_descriptor[0].columns : [c.name, c.type]] == [for c in local.positions.columns : [c.name, c.type]]
    )
    error_message = "Glue must use the exact Clean v1 columns and UTC partition layout."
  }
}
