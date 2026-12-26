variable "name" { type = string }
variable "region" { type = string }
variable "application" {
  type = object({
    workflow     = string
    api_id       = string
    worker_log   = string
    prepare_log  = string
    activate_log = string
  })
  default = null
}
variable "ingestion" {
  type    = object({ rule = string, stream = string })
  default = null
}

resource "aws_sns_topic" "alerts" {
  name = var.name
}

output "alarm_topic" { value = aws_sns_topic.alerts.arn }
