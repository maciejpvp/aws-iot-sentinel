variable "device_certificates" {
  type    = map(string)
  default = {}
}

module "ingestion" {
  count   = length(var.device_certificates) > 0 ? local.stack_count : 0
  source  = "../../modules/ingestion"
  name    = local.name
  stack   = var.stack_id
  account = var.dev_target.account_id
  region  = var.dev_target.region
  bucket  = module.lake[0].buckets.data
  devices = var.device_certificates
}
