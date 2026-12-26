locals {
  workflow_metrics = {
    workflow = "ExecutionsFailed"
    timeout  = "ExecutionsTimedOut"
  }
  workflow_alarms = var.application == null ? {} : {
    for key, metric in local.workflow_metrics : key => {
      metric     = metric
      namespace  = "AWS/States"
      dimensions = { StateMachineArn = var.application.workflow }
      statistic  = "Sum"
      threshold  = 0
    }
  }
  delivery_alarms = var.ingestion == null ? {} : {
    Failure = {
      metric     = "Failure"
      namespace  = "AWS/IoT"
      dimensions = { RuleName = var.ingestion.rule, ActionType = "Firehose" }
      statistic  = "Sum"
      threshold  = 0
    }
    "DeliveryToS3.DataFreshness" = {
      metric     = "DeliveryToS3.DataFreshness"
      namespace  = "AWS/Firehose"
      dimensions = { DeliveryStreamName = var.ingestion.stream }
      statistic  = "Maximum"
      threshold  = 600
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "service" {
  for_each = merge(local.workflow_alarms, local.delivery_alarms)

  alarm_name          = "${var.name}-${each.key}"
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  dimensions          = each.value.dimensions
  statistic           = each.value.statistic
  threshold           = each.value.threshold
  alarm_actions       = [aws_sns_topic.alerts.arn]
  period              = 60
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
}
