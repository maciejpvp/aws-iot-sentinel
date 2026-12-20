variable "scan_limit_bytes" {
  type     = number
  nullable = false
  validation {
    condition     = var.scan_limit_bytes >= 10485760
    error_message = "Set a per-query scan limit of at least 10 MiB."
  }
}
variable "name" { type = string }
variable "account_id" { type = string }

locals {
  buckets   = toset(["data", "results", "truth"])
  schema    = jsondecode(file("${path.module}/../../../contracts/v1/tables.json"))
  positions = local.schema.tables["clean.positions"]
}

resource "aws_s3_bucket" "lake" {
  for_each            = local.buckets
  bucket              = "${var.name}-${each.key}"
  force_destroy       = true
  object_lock_enabled = false
}

resource "aws_s3_bucket_public_access_block" "lake" {
  for_each                = aws_s3_bucket.lake
  bucket                  = each.value.bucket
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "lake" {
  for_each = aws_s3_bucket.lake
  bucket   = each.value.bucket
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "lake" {
  for_each = aws_s3_bucket.lake
  bucket   = each.value.bucket
  rule {
    id     = "expire-dev-data"
    status = "Enabled"
    filter {}
    expiration { days = 2 }
    abort_incomplete_multipart_upload { days_after_initiation = 1 }
  }
}

resource "aws_s3_bucket_policy" "tls" {
  for_each = aws_s3_bucket_public_access_block.lake
  bucket   = each.value.bucket
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = ["arn:aws:s3:::${each.value.bucket}", "arn:aws:s3:::${each.value.bucket}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
}

resource "aws_glue_catalog_database" "clean" {
  name = replace(var.name, "-", "_")
}

resource "aws_glue_catalog_table" "positions" {
  database_name = aws_glue_catalog_database.clean.name
  name          = "positions"
  table_type    = "EXTERNAL_TABLE"
  parameters    = { classification = "parquet", EXTERNAL = "TRUE" }

  dynamic "partition_keys" {
    for_each = local.positions.partitions
    content {
      name = partition_keys.value
      type = local.schema.partition_type
    }
  }

  storage_descriptor {
    location      = "s3://${aws_s3_bucket.lake["data"].bucket}/clean/positions/v1/"
    input_format  = "org.apache.hadoop.hive.ql.io.parquet.MapredParquetInputFormat"
    output_format = "org.apache.hadoop.hive.ql.io.parquet.MapredParquetOutputFormat"
    ser_de_info {
      serialization_library = "org.apache.hadoop.hive.ql.io.parquet.serde.ParquetHiveSerDe"
    }
    dynamic "columns" {
      for_each = local.positions.columns
      content {
        name = columns.value.name
        type = columns.value.type
      }
    }
  }
  lifecycle {
    precondition {
      condition     = local.schema.schema_version == 1
      error_message = "Expected the v1 column catalog."
    }
  }
}

resource "aws_athena_workgroup" "dev" {
  name          = var.name
  force_destroy = true
  configuration {
    enforce_workgroup_configuration    = true
    bytes_scanned_cutoff_per_query     = var.scan_limit_bytes
    publish_cloudwatch_metrics_enabled = true
    engine_version { selected_engine_version = "Athena engine version 3" }
    result_configuration {
      expected_bucket_owner = var.account_id
      output_location       = "s3://${aws_s3_bucket.lake["results"].bucket}/queries/"
      encryption_configuration { encryption_option = "SSE_S3" }
    }
  }
}

output "buckets" { value = { for k, b in aws_s3_bucket.lake : k => b.bucket } }
output "database" { value = aws_glue_catalog_database.clean.name }
output "table" { value = aws_glue_catalog_table.positions.name }
output "workgroup" { value = aws_athena_workgroup.dev.name }
