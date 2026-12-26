variable "publication_hour_utc" {
  type    = number
  default = null
  validation {
    condition     = var.publication_hour_utc == null ? true : var.application != null && contains(range(24), var.publication_hour_utc)
    error_message = "Choose an integer hour UTC from 0 to 23."
  }
}

resource "aws_cloudwatch_log_metric_filter" "published" {
  count          = var.publication_hour_utc == null ? 0 : 1
  name           = "${var.name}-published"
  log_group_name = var.application.activate_log
  pattern        = "{ $.published IS TRUE }"
  metric_transformation {
    name      = "Published"
    namespace = "Sentinel/${var.name}"
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "missing" {
  count               = length(aws_cloudwatch_log_metric_filter.published)
  alarm_name          = "${var.name}-missing"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  evaluation_periods  = 30
  treat_missing_data  = "notBreaching"

  metric_query {
    id          = "pub"
    return_data = false
    metric {
      metric_name = "Published"
      namespace   = "Sentinel/${var.name}"
      period      = 60
      stat        = "Sum"
    }
  }
  # Require all 30 minutes to be empty. Outside the window every minute is healthy.
  metric_query {
    id          = "window"
    return_data = true
    expression  = "IF(HOUR(clock) == ${var.publication_hour_utc} AND MINUTE(clock) < 30, FILL(pub, 0), 1)"
  }
  metric_query {
    id          = "clock"
    return_data = false
    expression  = "TIME_SERIES(1)"
  }
}
