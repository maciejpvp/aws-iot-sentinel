variable "application" {
  type    = bool
  default = false
}
locals {
  app     = var.application ? local.full : 0
  archive = "${path.root}/../../../bin/lambda.zip"
}
module "workflow" {
  count      = local.app
  source     = "../../modules/workflow"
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
  count  = local.app
  source = "../../modules/auth"
  name   = local.name
  region = var.dev_target.region
  domain = module.frontend[0].domain
}
module "api" {
  count   = local.app
  source  = "../../modules/api"
  name    = local.name
  bucket  = module.lake[0].buckets.data
  archive = local.archive
  issuer  = module.auth[0].issuer
  client  = module.auth[0].client
}
module "frontend" {
  count  = local.app
  source = "../../modules/frontend"
  name   = local.name
  api    = module.api[0].domain
  login  = module.auth[0].login
  client = module.auth[0].client
  dist   = "${path.root}/../../../dashboard/dist"
}
output "application" {
  value = local.app == 1 ? { domain = module.frontend[0].domain, pool = module.auth[0].pool, workflow = module.workflow[0].arn } : null
}
