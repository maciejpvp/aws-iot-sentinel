variable "name" { type = string }
variable "account" { type = string }
variable "region" { type = string }
variable "bucket" { type = string }
variable "results" { type = string }
variable "database" { type = string }
variable "queue" { type = string }
variable "definition" { type = string }
variable "archive" { type = string }
locals {
  data    = "arn:aws:s3:::${var.bucket}"
  results = "arn:aws:s3:::${var.results}"
  target  = "${var.region}:${var.account}"
  glue    = "arn:aws:glue:${local.target}"
}
module "control" {
  for_each    = toset(["prepare", "activate"])
  source      = "../function"
  name        = "${var.name}-${each.key}"
  archive     = var.archive
  handler     = each.key
  memory      = 512
  timeout     = 45
  environment = { BUCKET = var.bucket, DATABASE = var.database }
  permissions = each.key == "prepare" ? [{ Action = ["s3:GetObject"], Resource = ["${local.data}/control/*"] }] : [
    { Action = ["s3:GetObject"], Resource = ["${local.data}/work/*/published/*/manifest.json"] },
  { Action = ["s3:GetObject", "s3:PutObject"], Resource = ["${local.data}/published/active.json"] }]
}
resource "aws_iam_role" "workflow" {
  name                  = "${var.name}-workflow"
  force_detach_policies = true
  assume_role_policy    = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "states.amazonaws.com" }, Action = "sts:AssumeRole", Condition = { ArnEquals = { "aws:SourceArn" = "arn:aws:states:${local.target}:stateMachine:${var.name}" } } }] })
}
resource "aws_iam_role_policy" "workflow" {
  name = "workflow"
  role = aws_iam_role.workflow.name
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = "lambda:InvokeFunction", Resource = [for f in module.control : f.arn] },
    { Effect = "Allow", Action = "batch:SubmitJob", Resource = [var.definition, "arn:aws:batch:${local.target}:job-queue/${var.queue}", "arn:aws:batch:${local.target}:job/*"] },
    { Effect = "Allow", Action = ["batch:DescribeJobs", "batch:TerminateJob"], Resource = "*" },
    { Effect = "Allow", Action = ["events:PutTargets", "events:PutRule", "events:DescribeRule"], Resource = "arn:aws:events:${local.target}:rule/StepFunctionsGetEventsForBatchJobsRule" },
    { Effect = "Allow", Action = ["athena:StartQueryExecution", "athena:GetQueryExecution", "athena:GetQueryResults", "athena:StopQueryExecution", "athena:GetWorkGroup"], Resource = "arn:aws:athena:${local.target}:workgroup/${var.name}" },
    { Effect = "Allow", Action = ["glue:GetDatabase", "glue:GetTable", "glue:GetPartitions", "glue:BatchGetPartition"], Resource = ["${local.glue}:catalog", "${local.glue}:database/${var.database}", "${local.glue}:table/${var.database}/positions"] },
    { Effect = "Allow", Action = ["glue:CreateDatabase", "glue:DeleteDatabase", "glue:GetDatabase", "glue:GetTables", "glue:GetTable", "glue:GetPartitions", "glue:CreateTable", "glue:DeleteTable", "glue:UpdateTable"], Resource = ["${local.glue}:catalog", "${local.glue}:database/${var.database}_????????????????????????????????", "${local.glue}:table/${var.database}_????????????????????????????????/*"] },
    { Effect = "Allow", Action = ["s3:ListBucket", "s3:GetBucketLocation", "s3:ListBucketMultipartUploads"], Resource = [local.data, local.results] },
    { Effect = "Allow", Action = "s3:GetObject", Resource = ["${local.data}/clean/positions/v1/*", "${local.data}/work/*/features/*"] },
    { Effect = "Allow", Action = ["s3:PutObject", "s3:GetObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"], Resource = ["${local.results}/queries/*", "${local.data}/work/*/sql/*"] }
  ] })
}
locals {
  retry   = [{ ErrorEquals = ["Lambda.ServiceException", "Lambda.AWSLambdaException", "Lambda.SdkClientException", "Lambda.TooManyRequestsException", "Batch.ServerException", "Athena.TooManyRequestsException", "Athena.InternalServerException"], IntervalSeconds = 3, MaxAttempts = 3, BackoffRate = 2 }]
  failure = [{ ErrorEquals = ["States.ALL"], ResultPath = null, Next = "Failed" }]
  jobs = {
    Clean    = { next = "Features", command = "States.Array('-bucket','${var.bucket}','-job',$.job,'-database','${var.database}','-table','positions','-timeout','55m')" }
    Features = { next = "Analytics", command = "States.Array('-bucket','${var.bucket}','-stage','features','-job',$.Clean,'-date',$.Date,'-prefix',States.Format('{}/features',$.Prefix),'-timeout','55m')" }
    Export   = { next = "Publish", command = "States.Array('-bucket','${var.bucket}','-stage','export','-job',$.Clean,'-date',$.Date,'-prefix',$.Prefix,'-timeout','55m')" }
  }
  states = merge({ for stage, j in local.jobs : stage => {
    Type       = "Task", Resource = "arn:aws:states:::batch:submitJob.sync", TimeoutSeconds = 3900, Retry = local.retry, Catch = local.failure, ResultPath = null, Next = j.next,
    Parameters = { JobName = "${var.name}-${stage}", JobDefinition = var.definition, JobQueue = var.queue, ContainerOverrides = { "Command.$" = j.command } }
    } }, {
    Prepare = { Type = "Task", Resource = "arn:aws:states:::lambda:invoke", TimeoutSeconds = 60, Parameters = { FunctionName = module.control["prepare"].arn, "Payload.$" = "$" }, OutputPath = "$.Payload", Next = "Clean", Retry = local.retry, Catch = local.failure }
    Analytics = { Type = "Map", ItemsPath = "$.SQL", MaxConcurrency = 1, ResultPath = null, Next = "Export", Catch = local.failure,
      ItemSelector = { "Database.$" = "$$.Map.Item.Value.Database", "Query.$" = "$$.Map.Item.Value.Query", "Token.$" = "States.UUID()" },
      ItemProcessor = { ProcessorConfig = { Mode = "INLINE" }, StartAt = "Athena", States = {
        Athena = { Type = "Task", Resource = "arn:aws:states:::athena:startQueryExecution.sync", Parameters = { "QueryString.$" = "$.Query", "ClientRequestToken.$" = "$.Token", QueryExecutionContext = { "Database.$" = "$.Database" }, WorkGroup = var.name }, TimeoutSeconds = 900, Retry = local.retry, ResultPath = null, End = true }
    } } }
    Publish  = { Type = "Choice", Choices = [{ Variable = "$.activate", BooleanEquals = true, Next = "Activate" }], Default = "Done" }
    Activate = { Type = "Task", Resource = "arn:aws:states:::lambda:invoke", Parameters = { FunctionName = module.control["activate"].arn, Payload = { "prefix.$" = "$.Release", "expected.$" = "$.expected" } }, TimeoutSeconds = 60, Retry = local.retry, Catch = local.failure, ResultPath = null, Next = "Done" }
    Done     = { Type = "Pass", OutputPath = "$.Release", End = true }
    Failed   = { Type = "Fail", Error = "ReleaseFailed" }
  })
}
resource "aws_sfn_state_machine" "release" {
  name       = var.name
  role_arn   = aws_iam_role.workflow.arn
  type       = "STANDARD"
  definition = jsonencode({ StartAt = "Prepare", TimeoutSeconds = 18000, States = local.states })
  depends_on = [aws_iam_role_policy.workflow]
}
resource "aws_cloudwatch_metric_alarm" "fail" {
  alarm_name          = "${var.name}-workflow"
  namespace           = "AWS/States"
  metric_name         = "ExecutionsFailed"
  dimensions          = { StateMachineArn = aws_sfn_state_machine.release.arn }
  statistic           = "Sum"
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  period              = 60
  evaluation_periods  = 1
  treat_missing_data  = "notBreaching"
}
output "arn" { value = aws_sfn_state_machine.release.arn }
output "removable" { value = aws_iam_role.workflow.force_detach_policies && alltrue([for f in module.control : f.removable]) }
