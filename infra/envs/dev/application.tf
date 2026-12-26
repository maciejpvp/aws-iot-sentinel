variable "application" {
  type    = bool
  default = false
}

variable "e2e" {
  type    = bool
  default = false
  validation {
    condition     = !var.e2e || var.application
    error_message = "The bounded test requires the application."
  }
}

locals {
  application_count = var.application ? local.stack_count : 0
  archive           = "${path.root}/../../../bin/lambda.zip"
}

variable "schedule_minutes" {
  type    = number
  default = null
  validation {
    condition     = var.schedule_minutes == null || (var.application && !var.e2e && contains([15, 60], coalesce(var.schedule_minutes, 0)))
    error_message = "Scheduled releases require the application, 15 or 60 minutes and E2E disabled."
  }
}

module "workflow" {
  schedule   = var.schedule_minutes == null ? null : { minutes = var.schedule_minutes, end = var.expires_at }
  count      = local.application_count
  source     = "../../modules/workflow"
  e2e        = var.e2e
  name       = local.name
  account    = var.dev_target.account_id
  region     = var.dev_target.region
  bucket     = module.lake[0].buckets.data
  results    = module.lake[0].buckets.results
  database   = module.lake[0].database
  queue      = module.compute[0].queue
  definition = module.compute[0].definition
  archive    = local.archive
}

module "auth" {
  count  = local.application_count
  source = "../../modules/auth"
  name   = local.name
  region = var.dev_target.region
  domain = module.frontend[0].domain
}

module "api" {
  count   = local.application_count
  source  = "../../modules/api"
  e2e     = var.e2e
  name    = local.name
  bucket  = module.lake[0].buckets.data
  archive = local.archive
  issuer  = module.auth[0].issuer
  client  = module.auth[0].client
}

module "frontend" {
  count  = local.application_count
  source = "../../modules/frontend"
  name   = local.name
  api    = module.api[0].domain
  login  = module.auth[0].login
  client = module.auth[0].client
  dist   = "${path.root}/../../../dashboard/dist"
}

output "application" {
  value = local.application_count == 1 ? {
    domain   = module.frontend[0].domain
    pool     = module.auth[0].pool
    workflow = module.workflow[0].arn
  } : null
}
