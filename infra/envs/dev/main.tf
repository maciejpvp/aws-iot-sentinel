provider "aws" {
  region              = var.dev_target.region
  allowed_account_ids = [var.dev_target.account_id]

  default_tags {
    tags = local.stack_tags
  }
}

locals {
  stack_tags = {
    Project     = "aws-iot-sentinel"
    Environment = "dev"
    StackId     = var.stack_id
    ExpiresAt   = var.expires_at
  }
}

data "aws_caller_identity" "current" {
  lifecycle {
    postcondition {
      condition     = self.account_id == var.dev_target.account_id
      error_message = "The active AWS account does not match the approved dev account."
    }
  }
}

data "aws_region" "current" {
  lifecycle {
    postcondition {
      condition     = self.region == var.dev_target.region
      error_message = "The active AWS region does not match the approved dev region."
    }
  }
}
