mock_provider "aws" {
  mock_data "aws_subnet" {
    defaults = { vpc_id = "vpc-12345678", available_ip_address_count = 5 }
  }
  mock_data "aws_security_group" {
    defaults = { vpc_id = "vpc-12345678" }
  }

  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
      arn        = "arn:aws:iam::123456789012:role/test"
      user_id    = "test"
    }
  }

  mock_data "aws_region" {
    defaults = {
      region = "eu-central-1"
    }
  }
}

variables {
  network      = { subnet_id = "subnet-12345678", security_group_id = "sg-12345678", assign_public_ip = false }
  budget       = { maximum_usd = 1, estimated_usd = 0.25 }
  image_digest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  dev_target = {
    account_id = "123456789012"
    region     = "eu-central-1"
  }
  stack_id   = "test-01"
  expires_at = "2026-03-03T07:00:00Z"
}

run "dev_cleanup_tags" {
  command = plan

  assert {
    condition = local.stack_tags == {
      Project     = "aws-iot-sentinel"
      Environment = "dev"
      StackId     = "test-01"
      ExpiresAt   = "2026-03-03T07:00:00Z"
    }
    error_message = "Missing or incorrect ownership and expiration tags for dev cleanup."
  }
}

run "wrong_account" {
  command = plan
  override_data {
    target = data.aws_caller_identity.current
    values = { account_id = "999999999999" }
  }
  expect_failures = [data.aws_caller_identity.current]
}

run "wrong_region" {
  command = plan
  override_data {
    target = data.aws_region.current
    values = { region = "us-east-1" }
  }
  expect_failures = [data.aws_region.current]
}

run "invalid_target" {
  command = plan
  variables {
    dev_target = { account_id = "123", region = "eu-central-1" }
  }
  expect_failures = [var.dev_target]
}

run "invalid_region" {
  command = plan
  variables {
    dev_target = { account_id = "123456789012", region = "eu-central-1a" }
  }
  expect_failures = [var.dev_target]
}

run "invalid_stack" {
  command = plan
  variables {
    stack_id = ""
  }
  expect_failures = [var.stack_id]
}

run "missing_expiration" {
  command = plan
  variables {
    expires_at = ""
  }
  expect_failures = [var.expires_at]
}

run "dev_stack" {
  command = plan
  assert {
    condition = (
      aws_ecr_repository.worker.force_delete &&
      aws_ecr_repository.worker.image_tag_mutability == "IMMUTABLE" &&
      length(module.compute) == 1 &&
      length(module.ingestion) == 0 &&
      length(module.api) == 0 &&
      local.limits.worker == { memory_mib = 2048, timeout_seconds = 600 } &&
      local.limits.scan_bytes == 10485760 &&
      length(module.lake) == 1 &&
      module.compute[0].queue == local.name &&
      module.lake[0].workgroup == local.name
    )
    error_message = "Expected an ephemeral ECR and a complete stack without ingestion."
  }
}

run "repository_bootstrap" {
  command = plan
  variables {
    repository_only     = true
    application         = true
    device_certificates = { p001 = "arn:aws:iot:eu-central-1:123456789012:cert/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
    image_digest        = ""
  }
  assert {
    condition = (
      length(module.observability) == 0 &&
      length(module.compute) == 0 && length(module.lake) == 0 &&
      length(module.ingestion) == 0 && length(module.workflow) == 0 &&
      length(module.api) == 0 && length(module.auth) == 0 && length(module.frontend) == 0 &&
      aws_ecr_repository.worker.force_delete
    )
    error_message = "Bootstrap must only create a removable repository."
  }
}

run "no_image" {
  command = plan
  variables { image_digest = "" }
  expect_failures = [var.image_digest]
}

run "over_budget" {
  command = plan
  variables { budget = { maximum_usd = 1, estimated_usd = 2 } }
  expect_failures = [aws_ecr_repository.worker]
}

run "mismatched_network" {
  command = plan
  override_data {
    target = data.aws_security_group.dev
    values = { vpc_id = "vpc-87654321" }
  }
  expect_failures = [data.aws_security_group.dev]
}

run "no_free_ip" {
  command = plan
  override_data {
    target = data.aws_subnet.dev
    values = { available_ip_address_count = 0 }
  }
  expect_failures = [data.aws_subnet.dev]
}
