variable "stack" { type = string }
variable "name" { type = string }
variable "bucket" { type = string }
variable "account" { type = string }
variable "region" { type = string }
variable "devices" {
  type = map(string)
  validation {
    condition = (
      length(var.devices) > 0 &&
      length(distinct(values(var.devices))) == length(var.devices) &&
      alltrue([for id, cert in var.devices : (
        can(regex("^[A-Za-z0-9_-]{1,64}$", id)) &&
        can(regex("^arn:aws:iot:${var.region}:${var.account}:cert/[a-f0-9]{64}$", cert))
      )])
    )
    error_message = "Use unique pre-provisioned dev certificates and MQTT client IDs."
  }
}

locals {
  iot  = "arn:aws:iot:${var.region}:${var.account}"
  raw  = "arn:aws:s3:::${var.bucket}"
  rule = replace(var.name, "-", "_")
}

resource "aws_iot_thing" "device" {
  attributes = { stack_id = var.stack }
  for_each   = var.devices
  name       = "${var.name}-${each.key}"
}

resource "aws_iot_thing_principal_attachment" "device" {
  for_each  = var.devices
  thing     = aws_iot_thing.device[each.key].name
  principal = each.value
}

resource "aws_kinesis_firehose_delivery_stream" "raw" {
  name        = var.name
  destination = "extended_s3"
  server_side_encryption { enabled = true }
  extended_s3_configuration {
    role_arn            = aws_iam_role.delivery["firehose"].arn
    bucket_arn          = local.raw
    prefix              = "raw/positions/v1/ingest_date=!{timestamp:yyyy-MM-dd}/mqtt/"
    error_output_prefix = "errors/firehose/!{firehose:error-output-type}/"
    buffering_size      = 64
    buffering_interval  = 300
    compression_format  = "UNCOMPRESSED"
  }
  depends_on = [aws_iam_role_policy.firehose]
}

resource "aws_iot_topic_rule" "raw" {
  name        = local.rule
  enabled     = true
  sql_version = "2016-03-23"
  sql         = "SELECT phone_id, measured_ms, lat_deg, lon_deg, accuracy_m FROM 'phones/+/positions' WHERE phone_id = topic(2) AND clientid() = topic(2) AND clientid() IN ${jsonencode(keys(var.devices))}"
  firehose {
    role_arn             = aws_iam_role.delivery["iot"].arn
    delivery_stream_name = aws_kinesis_firehose_delivery_stream.raw.name
    separator            = "\n"
    batch_mode           = false
  }
  error_action {
    s3 {
      role_arn    = aws_iam_role.delivery["iot"].arn
      bucket_name = var.bucket
      key         = "errors/iot/$${newuuid()}.json"
    }
  }
  depends_on = [aws_iam_role_policy.iot]
}

output "stream" { value = aws_kinesis_firehose_delivery_stream.raw.name }

output "rule" { value = aws_iot_topic_rule.raw.name }
