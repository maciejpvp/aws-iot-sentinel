mock_provider "aws" {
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
