variable "e2e" {
  type    = bool
  default = false
}
variable "name" { type = string }
variable "account" { type = string }
variable "region" { type = string }
variable "bucket" { type = string }
variable "results" { type = string }
variable "database" { type = string }
variable "queue" { type = string }
variable "definition" { type = string }
variable "archive" { type = string }

locals {
  data    = "arn:aws:s3:::${var.bucket}"
  results = "arn:aws:s3:::${var.results}"
  target  = "${var.region}:${var.account}"
  glue    = "arn:aws:glue:${local.target}"
}

resource "aws_sfn_state_machine" "release" {
  name     = var.name
  role_arn = aws_iam_role.workflow.arn
  type     = "STANDARD"
  definition = jsonencode({
    StartAt        = "Prepare"
    TimeoutSeconds = var.e2e ? 1800 : 18000
    States         = local.states
  })
  depends_on = [aws_iam_role_policy.workflow]
}

resource "aws_cloudwatch_metric_alarm" "fail" {
  alarm_name          = "${var.name}-workflow"
  namespace           = "AWS/States"
  metric_name         = "ExecutionsFailed"
  dimensions          = { StateMachineArn = aws_sfn_state_machine.release.arn }
  statistic           = "Sum"
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  period              = 60
  evaluation_periods  = 1
  treat_missing_data  = "notBreaching"
}

output "arn" { value = aws_sfn_state_machine.release.arn }
output "removable" { value = aws_iam_role.workflow.force_detach_policies && alltrue([for f in module.control : f.removable]) }
