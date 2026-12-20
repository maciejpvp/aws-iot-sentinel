resource "aws_cloudwatch_metric_alarm" "delivery" {
  for_each = {
    Failure = {
      namespace  = "AWS/IoT"
      dimensions = { RuleName = aws_iot_topic_rule.raw.name, ActionType = "Firehose" }
      statistic  = "Sum"
      threshold  = 0
    }
    "DeliveryToS3.DataFreshness" = {
      namespace  = "AWS/Firehose"
      dimensions = { DeliveryStreamName = aws_kinesis_firehose_delivery_stream.raw.name }
      statistic  = "Maximum"
      threshold  = 600
    }
  }

  alarm_name          = "${var.name}-${each.key}"
  namespace           = each.value.namespace
  metric_name         = each.key
  dimensions          = each.value.dimensions
  statistic           = each.value.statistic
  threshold           = each.value.threshold
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
}
