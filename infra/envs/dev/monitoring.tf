variable "publication_hour_utc" {
  type        = number
  default     = null
  description = "Expect a new activation in the first half of this UTC hour each day."
  validation {
    condition     = var.publication_hour_utc == null || var.application
    error_message = "Publication monitoring requires the application."
  }
}

module "observability" {
  source = "../../modules/observability"
  count  = var.application || length(var.device_certificates) > 0 ? local.stack_count : 0
  name   = local.name
  region = var.dev_target.region
  application = var.application ? {
    workflow     = module.workflow[0].arn
    api_id       = module.api[0].id
    worker_log   = module.compute[0].log_group
    prepare_log  = module.workflow[0].log_groups.prepare
    activate_log = module.workflow[0].log_groups.activate
  } : null
  ingestion            = one(module.ingestion)
  publication_hour_utc = var.publication_hour_utc
}

output "alarm_topic" { value = one(module.observability[*].alarm_topic) }
