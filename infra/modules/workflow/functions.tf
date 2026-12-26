locals {
  controls = {
    prepare = {
      memory      = 512
      timeout     = 45
      environment = { BUCKET = var.bucket, DATABASE = var.database }
      permissions = [
        { Action = ["s3:GetObject"], Resource = ["${local.data}/control/*", "${local.data}/raw/positions/v1/ingest_date=*/mqtt/*", "${local.data}/published/active.json"] },
        { Action = ["s3:PutObject"], Resource = ["${local.data}/control/mqtt/frozen/*"] },
        { Action = ["s3:ListBucket"], Resource = [local.data], Condition = { StringLike = { "s3:prefix" = ["control/mqtt/frozen/triggers/*", "raw/positions/v1/ingest_date=", "published/active.json"] } } }
      ]
    }
    activate = {
      memory      = 512
      timeout     = 45
      environment = { BUCKET = var.bucket, DATABASE = var.database }
      permissions = [
        { Action = ["s3:GetObject"], Resource = ["${local.data}/work/*/published/*/manifest.json"] },
        { Action = ["s3:GetObject", "s3:PutObject"], Resource = ["${local.data}/published/active.json"] }
      ]
    }
  }
}

module "control" {
  source   = "../function"
  for_each = local.controls

  name        = "${var.name}-${each.key}"
  archive     = var.archive
  handler     = each.key
  memory      = each.value.memory
  timeout     = each.value.timeout
  environment = each.value.environment
  permissions = each.value.permissions
}
