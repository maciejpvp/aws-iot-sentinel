locals {
  name        = "iot-dev-${var.dev_target.account_id}-${var.dev_target.region}-${var.stack_id}"
  stack_count = var.repository_only ? 0 : 1

  clean_limits = {
    worker     = { memory_mib = 2048, timeout_seconds = 600 }
    scan_bytes = 10485760
  }
  application_limits = {
    worker     = { memory_mib = 8192, timeout_seconds = 3600 }
    scan_bytes = 2147483648
  }
  e2e_limits = {
    worker     = { memory_mib = 8192, timeout_seconds = 900 }
    scan_bytes = 134217728
  }
  limits = var.e2e ? local.e2e_limits : var.application ? local.application_limits : local.clean_limits
}

# The repository is the only resource needed to push the first immutable image.
resource "aws_ecr_repository" "worker" {
  name                 = local.name
  force_delete         = true
  image_tag_mutability = "IMMUTABLE"
  encryption_configuration { encryption_type = "AES256" }
  lifecycle {
    precondition {
      condition     = var.budget.estimated_usd > 0 && var.budget.estimated_usd <= var.budget.maximum_usd
      error_message = "The estimated dev run must fit the approved budget."
    }
  }
}

data "aws_subnet" "dev" {
  id = var.network.subnet_id
  lifecycle {
    postcondition {
      condition     = self.available_ip_address_count > 0
      error_message = "No free address for the Fargate task."
    }
  }
}

data "aws_security_group" "dev" {
  count = var.network.security_group_id == null ? 0 : 1
  id    = var.network.security_group_id
  lifecycle {
    postcondition {
      condition     = self.vpc_id == data.aws_subnet.dev.vpc_id
      error_message = "The security group and subnet must belong to the same VPC."
    }
  }
}

resource "aws_security_group" "e2e" {
  count   = var.network.security_group_id == null ? local.stack_count : 0
  name    = local.name
  vpc_id  = data.aws_subnet.dev.vpc_id
  ingress = []
  egress {
    protocol    = "tcp"
    from_port   = 443
    to_port     = 443
    cidr_blocks = ["0.0.0.0/0"]
  }
}

module "lake" {
  count            = local.stack_count
  source           = "../../modules/lake"
  scan_limit_bytes = local.limits.scan_bytes
  name             = local.name
  account_id       = var.dev_target.account_id
}

module "compute" {
  count        = local.stack_count
  source       = "../../modules/compute"
  name         = local.name
  region       = var.dev_target.region
  account_id   = var.dev_target.account_id
  network      = var.network.security_group_id != null ? var.network : merge(var.network, { security_group_id = aws_security_group.e2e[0].id })
  analytics    = var.application
  limits       = local.limits.worker
  bucket       = module.lake[0].buckets.data
  database     = module.lake[0].database
  table        = module.lake[0].table
  repository   = aws_ecr_repository.worker.name
  image_digest = var.image_digest
}

output "inventory" {
  value = {
    account_id     = var.dev_target.account_id
    region         = var.dev_target.region
    stack_id       = var.stack_id
    repository     = aws_ecr_repository.worker.name
    repository_url = aws_ecr_repository.worker.repository_url
    buckets        = one(module.lake[*].buckets)
    database       = one(module.lake[*].database)
    table          = one(module.lake[*].table)
    workgroup      = one(module.lake[*].workgroup)
    batch          = one(module.compute[*])
    image_digest   = var.image_digest
  }
}
