variable "stack" { type = string }
variable "name" { type = string }
variable "bucket" { type = string }
variable "account" { type = string }
variable "region" { type = string }
variable "devices" {
  type = map(string)
  validation {
    condition     = length(var.devices) > 0 && length(distinct(values(var.devices))) == length(var.devices) && alltrue([for id, cert in var.devices : can(regex("^[A-Za-z0-9_-]{1,64}$", id)) && can(regex("^arn:aws:iot:${var.region}:${var.account}:cert/[a-f0-9]{64}$", cert))])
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
resource "aws_iot_policy" "device" {
  for_each = var.devices
  name     = aws_iot_thing.device[each.key].name
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = "iot:Connect", Resource = "${local.iot}:client/${each.key}" },
  { Effect = "Allow", Action = "iot:Publish", Resource = "${local.iot}:topic/phones/${each.key}/positions" }] })
}
resource "aws_iot_policy_attachment" "device" {
  for_each = var.devices
  policy   = aws_iot_policy.device[each.key].name
  target   = each.value
}
resource "aws_iam_role" "delivery" {
  for_each              = toset(["iot", "firehose"])
  name                  = "${var.name}-${each.key}"
  force_detach_policies = true
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect    = "Allow", Principal = { Service = "${each.key}.amazonaws.com" }, Action = "sts:AssumeRole",
    Condition = each.key == "iot" ? { StringEquals = { "aws:SourceAccount" = var.account }, ArnEquals = { "aws:SourceArn" = "${local.iot}:rule/${local.rule}" } } : { StringEquals = { "sts:ExternalId" = var.account } }
  }] })
}
resource "aws_iam_role_policy" "firehose" {
  name = "delivery"
  role = aws_iam_role.delivery["firehose"].name
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = ["s3:GetBucketLocation", "s3:ListBucket", "s3:ListBucketMultipartUploads"], Resource = local.raw },
  { Effect = "Allow", Action = ["s3:AbortMultipartUpload", "s3:GetObject", "s3:PutObject"], Resource = ["${local.raw}/raw/positions/v1/ingest_date=*/mqtt/*", "${local.raw}/errors/firehose/*"] }] })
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
resource "aws_iam_role_policy" "iot" {
  name = "delivery"
  role = aws_iam_role.delivery["iot"].name
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = "firehose:PutRecord", Resource = aws_kinesis_firehose_delivery_stream.raw.arn },
  { Effect = "Allow", Action = "s3:PutObject", Resource = "${local.raw}/errors/iot/*" }] })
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
resource "aws_cloudwatch_metric_alarm" "delivery" {
  for_each            = toset(["Failure", "DeliveryToS3.DataFreshness"])
  alarm_name          = "${var.name}-${each.key}"
  namespace           = each.key == "Failure" ? "AWS/IoT" : "AWS/Firehose"
  metric_name         = each.key
  dimensions          = each.key == "Failure" ? tomap({ RuleName = local.rule, ActionType = "Firehose" }) : tomap({ DeliveryStreamName = var.name })
  statistic           = each.key == "Failure" ? "Sum" : "Maximum"
  period              = 300
  evaluation_periods  = 1
  threshold           = each.key == "Failure" ? 0 : 600
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
}
output "stream" { value = aws_kinesis_firehose_delivery_stream.raw.name }

