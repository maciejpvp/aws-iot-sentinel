variable "schedule" {
  type    = object({ minutes = number, end = string })
  default = null
  validation {
    condition     = var.schedule == null ? true : contains([15, 60], var.schedule.minutes) && !var.e2e
    error_message = "Use 15 or 60 minutes outside the bounded E2E run."
  }
}

resource "aws_iam_role" "scheduler" {
  count                 = var.schedule == null ? 0 : 1
  name                  = "${var.name}-scheduler"
  force_detach_policies = true
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "scheduler.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = {
        StringEquals = { "aws:SourceAccount" = var.account }
        ArnEquals    = { "aws:SourceArn" = "arn:aws:scheduler:${local.target}:schedule-group/default" }
      }
    }]
  })
}

resource "aws_iam_role_policy" "scheduler" {
  count = length(aws_iam_role.scheduler)
  name  = "invoke"
  role  = aws_iam_role.scheduler[0].name
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "states:StartExecution", Resource = aws_sfn_state_machine.release.arn }]
  })
}

resource "aws_scheduler_schedule" "release" {
  count               = length(aws_iam_role.scheduler)
  name                = var.name
  group_name          = "default"
  schedule_expression = "rate(${var.schedule.minutes} minutes)"
  end_date            = var.schedule.end
  state               = "ENABLED"
  flexible_time_window { mode = "OFF" }
  target {
    arn      = aws_sfn_state_machine.release.arn
    role_arn = aws_iam_role.scheduler[0].arn
    input    = <<-JSON
      {"freeze":{"cutoff":"<aws.scheduler.scheduled-time>"},"activate":true}
    JSON
    retry_policy {
      maximum_event_age_in_seconds = 300
      maximum_retry_attempts       = 2
    }
  }
  depends_on = [aws_iam_role_policy.scheduler]
}
