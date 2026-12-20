resource "aws_cloudwatch_log_group" "worker" {
  name                        = "/aws/batch/${var.name}"
  retention_in_days           = 1
  deletion_protection_enabled = false
  skip_destroy                = false
}

resource "aws_batch_compute_environment" "dev" {
  name  = var.name
  type  = "MANAGED"
  state = "ENABLED"
  compute_resources {
    type               = "FARGATE"
    max_vcpus          = 1
    subnets            = [var.network.subnet_id]
    security_group_ids = [var.network.security_group_id]
  }
}

resource "aws_batch_job_queue" "dev" {
  name     = var.name
  state    = "ENABLED"
  priority = 1
  compute_environment_order {
    order               = 1
    compute_environment = aws_batch_compute_environment.dev.arn
  }
}

locals {
  public_ip = var.network.assign_public_ip ? "ENABLED" : "DISABLED"
}

resource "aws_batch_job_definition" "clean" {
  name                       = var.name
  type                       = "container"
  platform_capabilities      = ["FARGATE"]
  deregister_on_new_revision = true
  propagate_tags             = true
  parameters                 = { job = "control/r01/duplicate-job.json" }
  retry_strategy { attempts = 1 }
  timeout { attempt_duration_seconds = var.limits.timeout_seconds }
  container_properties = jsonencode({
    image            = "${var.account_id}.dkr.ecr.${var.region}.amazonaws.com/${var.repository}@${var.image_digest}"
    executionRoleArn = aws_iam_role.worker["execution"].arn
    jobRoleArn       = aws_iam_role.worker["task"].arn
    command          = ["-bucket", var.bucket, "-job", "Ref::job", "-database", var.database, "-table", var.table, "-timeout", "9m"]
    resourceRequirements = [
      { type = "VCPU", value = "1" },
      { type = "MEMORY", value = tostring(var.limits.memory_mib) }
    ]
    runtimePlatform      = { cpuArchitecture = "X86_64", operatingSystemFamily = "LINUX" }
    networkConfiguration = { assignPublicIp = local.public_ip }
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.worker.name
        awslogs-region        = var.region
        awslogs-stream-prefix = "clean"
      }
    }
  })
  depends_on = [aws_iam_role_policy.execution, aws_iam_role_policy.task, aws_iam_role_policy.analytics]
}

output "queue" { value = aws_batch_job_queue.dev.name }
output "compute" { value = aws_batch_compute_environment.dev.name }
output "definition" { value = aws_batch_job_definition.clean.arn }
output "log_group" { value = aws_cloudwatch_log_group.worker.name }
output "roles" { value = local.role_names }
