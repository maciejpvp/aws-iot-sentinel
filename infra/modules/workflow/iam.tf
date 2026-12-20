resource "aws_iam_role" "workflow" {
  name                  = "${var.name}-workflow"
  force_detach_policies = true
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "states.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = {
        ArnEquals = { "aws:SourceArn" = "arn:aws:states:${local.target}:stateMachine:${var.name}" }
      }
    }]
  })
}

resource "aws_iam_role_policy" "workflow" {
  name = "workflow"
  role = aws_iam_role.workflow.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "lambda:InvokeFunction"
        Resource = [for f in module.control : f.arn]
      },
      {
        Effect = "Allow"
        Action = "batch:SubmitJob"
        Resource = [
          var.definition,
          "arn:aws:batch:${local.target}:job-queue/${var.queue}",
          "arn:aws:batch:${local.target}:job/*",
        ]
      },
      {
        Effect   = "Allow"
        Action   = ["batch:DescribeJobs", "batch:TerminateJob"]
        Resource = "*"
      },
      {
        Effect   = "Allow"
        Action   = ["events:PutTargets", "events:PutRule", "events:DescribeRule"]
        Resource = "arn:aws:events:${local.target}:rule/StepFunctionsGetEventsForBatchJobsRule"
      },
      {
        Effect = "Allow"
        Action = [
          "athena:StartQueryExecution",
          "athena:GetQueryExecution",
          "athena:GetQueryResults",
          "athena:StopQueryExecution",
          "athena:GetWorkGroup",
        ]
        Resource = "arn:aws:athena:${local.target}:workgroup/${var.name}"
      },
      {
        Effect = "Allow"
        Action = ["glue:GetDatabase", "glue:GetTable", "glue:GetPartitions", "glue:BatchGetPartition"]
        Resource = [
          "${local.glue}:catalog",
          "${local.glue}:database/${var.database}",
          "${local.glue}:table/${var.database}/positions",
        ]
      },
      {
        Effect = "Allow"
        Action = [
          "glue:CreateDatabase",
          "glue:DeleteDatabase",
          "glue:GetDatabase",
          "glue:GetTables",
          "glue:GetTable",
          "glue:GetPartitions",
          "glue:CreateTable",
          "glue:DeleteTable",
          "glue:UpdateTable",
        ]
        Resource = [
          "${local.glue}:catalog",
          "${local.glue}:database/${var.database}_????????????????????????????????",
          "${local.glue}:table/${var.database}_????????????????????????????????/*",
        ]
      },
      {
        Effect   = "Allow"
        Action   = ["s3:ListBucket", "s3:GetBucketLocation", "s3:ListBucketMultipartUploads"]
        Resource = [local.data, local.results]
      },
      {
        Effect   = "Allow"
        Action   = "s3:GetObject"
        Resource = ["${local.data}/clean/positions/v1/*", "${local.data}/work/*/features/*"]
      },
      {
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:GetObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"]
        Resource = ["${local.results}/queries/*", "${local.data}/work/*/sql/*"]
      }
    ]
  })
}
