mock_provider "aws" {
  override_during = plan
  mock_resource "aws_batch_compute_environment" {
    defaults = { arn = "arn:aws:batch:eu-central-1:123456789012:compute-environment/clean" }
  }
}

run "bounded_temporary_worker" {
  command = plan
  module { source = "../../modules/compute" }
  variables {
    analytics    = true
    name         = "iot-dev-test"
    account_id   = "123456789012"
    region       = "eu-central-1"
    bucket       = "iot-dev-test-data"
    database     = "iot_dev_test"
    table        = "positions"
    repository   = "iot-dev-test"
    image_digest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    limits       = { memory_mib = 2048, timeout_seconds = 600 }
    network      = { subnet_id = "subnet-12345678", security_group_id = "sg-12345678", assign_public_ip = false }
  }
  override_resource {
    target          = aws_iam_role.worker["task"]
    values          = { arn = "arn:aws:iam::123456789012:role/task" }
    override_during = plan
  }
  override_resource {
    target          = aws_iam_role.worker["execution"]
    values          = { arn = "arn:aws:iam::123456789012:role/execution" }
    override_during = plan
  }
  assert {
    condition = (
      alltrue([for r in aws_iam_role.worker : r.force_detach_policies]) &&
      !aws_cloudwatch_log_group.worker.skip_destroy &&
      !aws_cloudwatch_log_group.worker.deletion_protection_enabled &&
      aws_cloudwatch_log_group.worker.retention_in_days == 1 &&
      aws_batch_job_definition.clean.deregister_on_new_revision
    )
    error_message = "Temporary logs, job definitions and IAM roles must be removable."
  }
  assert {
    condition = (
      aws_batch_compute_environment.dev.compute_resources[0].type == "FARGATE" &&
      aws_batch_compute_environment.dev.compute_resources[0].max_vcpus == 1 &&
      aws_batch_job_definition.clean.retry_strategy[0].attempts == 1 &&
      aws_batch_job_definition.clean.timeout[0].attempt_duration_seconds == 600 &&
      one(aws_batch_job_queue.dev.compute_environment_order).compute_environment == aws_batch_compute_environment.dev.arn
    )
    error_message = "Fargate limits and queue wiring must match dev."
  }
  assert {
    condition = (
      jsondecode(aws_batch_job_definition.clean.container_properties).image == "123456789012.dkr.ecr.eu-central-1.amazonaws.com/iot-dev-test@${var.image_digest}" &&
      jsondecode(aws_batch_job_definition.clean.container_properties).jobRoleArn == aws_iam_role.worker["task"].arn &&
      jsondecode(aws_batch_job_definition.clean.container_properties).executionRoleArn == aws_iam_role.worker["execution"].arn &&
      jsondecode(aws_batch_job_definition.clean.container_properties).networkConfiguration.assignPublicIp == "DISABLED"
    )
    error_message = "The task must use the selected digest, separate roles and explicit network mode."
  }
  assert {
    condition = (
      jsondecode(aws_iam_role_policy.analytics[0].policy).Statement[2].Condition.StringLike["s3:prefix"] == ["work/*/sql/*", "control/*/*/clean.json"] &&
      !strcontains(aws_iam_role_policy.execution.policy, "s3:") &&
      strcontains(aws_iam_role_policy.task.policy, "/control/*/*/*/quarantine.json") &&
      !strcontains(aws_iam_role_policy.task.policy, "/errors/") &&
      !strcontains(aws_iam_role_policy.task.policy, "truth") &&
      !strcontains(aws_iam_role_policy.task.policy, "results") &&
      !strcontains(jsonencode(jsondecode(aws_iam_role_policy.task.policy).Statement[1]), "/raw/") &&
      jsondecode(aws_iam_role_policy.task.policy).Statement[0].Resource == ["arn:aws:s3:::iot-dev-test-data/raw/positions/v1/*", "arn:aws:s3:::iot-dev-test-data/raw/entities/v1/devices.json", "arn:aws:s3:::iot-dev-test-data/control/*"]
    )
    error_message = "Restrict input access to the data bucket."
  }
}
