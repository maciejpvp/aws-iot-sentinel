locals {
  role_names = { execution = "${var.name}-execution", task = "${var.name}-task" }
  glue       = "arn:aws:glue:${var.region}:${var.account_id}"
  data       = "arn:aws:s3:::${var.bucket}"
}

resource "aws_iam_role" "worker" {
  for_each              = local.role_names
  name                  = each.value
  force_detach_policies = true
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
      Condition = {
        StringEquals = { "aws:SourceAccount" = var.account_id }
        ArnLike      = { "aws:SourceArn" = "arn:aws:ecs:${var.region}:${var.account_id}:*" }
      }
    }]
  })
}

resource "aws_iam_role_policy" "execution" {
  role = aws_iam_role.worker["execution"].name
  name = "pull-and-log"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["ecr:GetAuthorizationToken"], Resource = "*" },
      {
        Effect   = "Allow"
        Action   = ["ecr:BatchCheckLayerAvailability", "ecr:GetDownloadUrlForLayer", "ecr:BatchGetImage"]
        Resource = "arn:aws:ecr:${var.region}:${var.account_id}:repository/${var.repository}"
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.region}:${var.account_id}:log-group:${aws_cloudwatch_log_group.worker.name}:log-stream:*"
      }
    ]
  })
}

resource "aws_iam_role_policy" "task" {
  role = aws_iam_role.worker["task"].name
  name = "clean"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = ["${local.data}/raw/positions/v1/*", "${local.data}/raw/entities/v1/devices.json", "${local.data}/control/*"]
      },
      {
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = ["${local.data}/clean/positions/v1/*", "${local.data}/control/*/*/clean.json", "${local.data}/control/*/*/*/quarantine.json"]
      },
      {
        Effect   = "Allow"
        Action   = ["glue:GetTable", "glue:CreatePartition", "glue:GetPartition"]
        Resource = ["${local.glue}:catalog", "${local.glue}:database/${var.database}", "${local.glue}:table/${var.database}/${var.table}"]
      }
    ]
  })
}

resource "aws_iam_role_policy" "analytics" {
  count = var.analytics ? 1 : 0
  role  = aws_iam_role.worker["task"].name
  name  = "analytics"
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    {
      Effect   = "Allow"
      Action   = ["s3:GetObject"]
      Resource = ["${local.data}/clean/positions/v1/*", "${local.data}/work/*/features/*", "${local.data}/work/*/sql/*", "${local.data}/work/*/published/*"]
    },
    {
      Effect   = "Allow"
      Action   = ["s3:PutObject"]
      Resource = ["${local.data}/work/*/features/*", "${local.data}/work/*/published/*"]
    },
    {
      Effect    = "Allow"
      Action    = "s3:ListBucket"
      Resource  = local.data
      Condition = { StringLike = { "s3:prefix" = ["work/*/sql/*", "control/*/*/clean.json"] } }
    },
  ] })
}
