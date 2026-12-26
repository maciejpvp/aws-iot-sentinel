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


run "integrated" {
  command = plan
  variables {
    schedule_minutes    = 15
    application         = true
    device_certificates = { p001 = "arn:aws:iot:eu-central-1:123456789012:cert/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
  }
  assert {
    condition = (
      length(module.observability) == 1 &&
      local.limits.worker == { memory_mib = 8192, timeout_seconds = 3600 } &&
      local.limits.scan_bytes == 2147483648 &&
      length(module.api[0].routes) == 9 && module.api[0].protected &&
      module.api[0].routes.discovery == "GET /api/v1/discovery" &&
      module.frontend[0].removable && module.auth[0].removable &&
      module.workflow[0].removable && module.ingestion[0].stream == local.name
    )
    error_message = "Wire all dev services with the built Lambda and dashboard."
  }
}

run "bounded_e2e" {
  command = plan
  variables {
    application = true
    e2e         = true
    stack_id    = "e2e-demo"
    network     = { subnet_id = "subnet-12345678", security_group_id = null, assign_public_ip = true }
  }
  assert {
    condition = (
      length(module.observability) == 1 &&
      length(aws_security_group.e2e[0].ingress) == 0 &&
      one(aws_security_group.e2e[0].egress).to_port == 443 &&
      local.limits.worker == { memory_mib = 8192, timeout_seconds = 900 } &&
      local.limits.scan_bytes == 134217728 && length(module.ingestion) == 0 &&
      module.api[0].protected && module.frontend[0].removable && module.workflow[0].removable
    )
    error_message = "Bound the E2E run and leave MQTT disabled without a certificate."
  }
}
