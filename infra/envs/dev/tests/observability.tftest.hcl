mock_provider "aws" {
  override_during = plan
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:eu-west-1:123456789012:test" }
  }
}
variables {
  name   = "iot-dev-test"
  region = "eu-west-1"
  application = {
    workflow     = "arn:aws:states:eu-west-1:123456789012:stateMachine:test"
    api_id       = "testapi"
    worker_log   = "/aws/batch/test"
    prepare_log  = "/aws/lambda/test-prepare"
    activate_log = "/aws/lambda/iot-dev-test-activate"
  }
  ingestion = { rule = "iot_test", stream = "stream-test" }
}
run "services" {
  command = plan
  module { source = "../../modules/observability" }
  assert {
    condition = (
      length(jsondecode(one(aws_cloudwatch_dashboard.release).dashboard_body).widgets) == 7 &&
      alltrue([for token in ["testapi", "4xx", "5xx", "p95", "batch_wait_ms", "duration_ms", "rejected", "duplicates", "age_s", "DeliveryToS3.DataFreshness"] : strcontains(one(aws_cloudwatch_dashboard.release).dashboard_body, token)]) &&
      length(aws_cloudwatch_metric_alarm.missing) == 0 &&
      length(aws_cloudwatch_log_metric_filter.published) == 0 &&
      aws_cloudwatch_metric_alarm.service["workflow"].metric_name == "ExecutionsFailed" &&
      aws_cloudwatch_metric_alarm.service["timeout"].metric_name == "ExecutionsTimedOut" &&
      alltrue([for alarm in aws_cloudwatch_metric_alarm.service : one(alarm.alarm_actions) == output.alarm_topic && alarm.period == 60 && alarm.evaluation_periods == 1 && alarm.treat_missing_data == "notBreaching"]) &&
      length(aws_cloudwatch_metric_alarm.service) == 4 &&
      one(aws_cloudwatch_dashboard.release).dashboard_name == var.name &&
      aws_sns_topic.alerts.name == var.name
    )
    error_message = "Keep the dashboard and one-minute service alarms on one topic. No window by default."
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.service["Failure"].dimensions.RuleName == var.ingestion.rule &&
      aws_cloudwatch_metric_alarm.service["Failure"].statistic == "Sum" &&
      aws_cloudwatch_metric_alarm.service["Failure"].threshold == 0 &&
      aws_cloudwatch_metric_alarm.service["DeliveryToS3.DataFreshness"].dimensions.DeliveryStreamName == var.ingestion.stream &&
      aws_cloudwatch_metric_alarm.service["DeliveryToS3.DataFreshness"].statistic == "Maximum" &&
      aws_cloudwatch_metric_alarm.service["DeliveryToS3.DataFreshness"].threshold == 600
    )
    error_message = "Monitor failed IoT actions and a delivery delay above ten minutes."
  }
}
run "mqtt_only" {
  command = plan
  module { source = "../../modules/observability" }
  variables { application = null }
  assert {
    condition     = length(aws_cloudwatch_dashboard.release) == 0 && length(aws_cloudwatch_metric_alarm.service) == 2
    error_message = "MQTT alone needs only the delivery alarms."
  }
}
run "expected_release" {
  command = plan
  module { source = "../../modules/observability" }
  variables {
    publication_hour_utc = 0
    ingestion            = null
  }
  assert {
    condition = (
      length(jsondecode(one(aws_cloudwatch_dashboard.release).dashboard_body).widgets) == 6 &&
      one(aws_cloudwatch_metric_alarm.missing).evaluation_periods == 30 &&
      one(one(aws_cloudwatch_metric_alarm.missing).alarm_actions) == output.alarm_topic &&
      anytrue([for q in one(aws_cloudwatch_metric_alarm.missing).metric_query : q.return_data && q.expression == "IF(HOUR(clock) == 0 AND MINUTE(clock) < 30, FILL(pub, 0), 1)"]) &&
      one(aws_cloudwatch_log_metric_filter.published).log_group_name == "/aws/lambda/iot-dev-test-activate" &&
      one(aws_cloudwatch_log_metric_filter.published).pattern == "{ $.published IS TRUE }"
    )
    error_message = "Only a new activation in the expected UTC window counts."
  }
}
