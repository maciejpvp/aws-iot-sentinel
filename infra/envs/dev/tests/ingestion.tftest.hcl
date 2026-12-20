mock_provider "aws" {
  override_during = plan
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/test" }
  }
}
run "mqtt" {
  command = plan
  module { source = "../../modules/ingestion" }
  variables {
    stack   = "test"
    name    = "iot-dev-test"
    account = "123456789012"
    region  = "eu-west-1"
    bucket  = "iot-dev-test-data"
    devices = { a = "arn:aws:iot:eu-west-1:123456789012:cert/${join("", [for i in range(64) : "a"])}" }
  }
  assert {
    condition = (
      strcontains(aws_iot_topic_rule.raw.sql, "clientid() IN [\"a\"]") &&
      one(aws_iot_topic_rule.raw.firehose).separator == "\n" &&
      !one(aws_iot_topic_rule.raw.firehose).batch_mode &&
      aws_kinesis_firehose_delivery_stream.raw.extended_s3_configuration[0].buffering_size == 64 &&
      alltrue([for r in aws_iam_role.delivery : r.force_detach_policies]) &&
      endswith(jsondecode(aws_iot_policy.device["a"].policy).Statement[1].Resource, "/phones/a/positions")
    )
    error_message = "Keep MQTT clients isolated and exactly one LF per record."
  }
  assert {
    condition = (
      jsondecode(aws_iam_role.delivery["iot"].assume_role_policy).Statement[0].Condition == {
        StringEquals = { "aws:SourceAccount" = var.account }
        ArnEquals    = { "aws:SourceArn" = "arn:aws:iot:eu-west-1:123456789012:rule/iot_dev_test" }
      } &&
      jsondecode(aws_iam_role.delivery["firehose"].assume_role_policy).Statement[0].Condition == {
        StringEquals = { "sts:ExternalId" = var.account }
      }
    )
    error_message = "Restrict IoT to this rule and Firehose to the dev account."
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.delivery["Failure"].dimensions.RuleName == aws_iot_topic_rule.raw.name &&
      aws_cloudwatch_metric_alarm.delivery["Failure"].statistic == "Sum" &&
      aws_cloudwatch_metric_alarm.delivery["Failure"].threshold == 0 &&
      aws_cloudwatch_metric_alarm.delivery["DeliveryToS3.DataFreshness"].dimensions.DeliveryStreamName == aws_kinesis_firehose_delivery_stream.raw.name &&
      aws_cloudwatch_metric_alarm.delivery["DeliveryToS3.DataFreshness"].statistic == "Maximum" &&
      aws_cloudwatch_metric_alarm.delivery["DeliveryToS3.DataFreshness"].threshold == 600
    )
    error_message = "Monitor failed IoT actions and a delivery delay above ten minutes."
  }
}

run "reject_shared_certificate" {
  command = plan
  module { source = "../../modules/ingestion" }
  variables {
    stack   = "test"
    name    = "iot-dev-test"
    account = "123456789012"
    region  = "eu-west-1"
    bucket  = "iot-dev-test-data"
    devices = { for k in ["a", "b"] : k => "arn:aws:iot:eu-west-1:123456789012:cert/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
  }
  expect_failures = [var.devices]
}
