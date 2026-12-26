locals {
  retry = [{
    ErrorEquals = [
      "Lambda.ServiceException", "Lambda.AWSLambdaException",
      "Lambda.SdkClientException", "Lambda.TooManyRequestsException",
      "Batch.ServerException", "Athena.TooManyRequestsException", "Athena.InternalServerException"
    ]
    IntervalSeconds = 3
    MaxAttempts     = 3
    BackoffRate     = 2
  }]
  failure = [{ ErrorEquals = ["States.ALL"], ResultPath = null, Next = "Failed" }]

  worker_timeout = var.e2e ? "14m" : "55m"
  jobs = {
    Clean = {
      next    = "Features"
      command = "States.Array('-bucket','${var.bucket}','-job',$.job,'-database','${var.database}','-table','positions','-timeout','${local.worker_timeout}')"
    }
    Features = {
      next    = "Analytics"
      command = "States.Array('-bucket','${var.bucket}','-stage','features','-job',$.Clean,'-date',$.Date,'-prefix',States.Format('{}/features',$.Prefix),'-timeout','${local.worker_timeout}')"
    }
    Export = {
      next    = "Publish"
      command = "States.Array('-bucket','${var.bucket}','-stage','export','-job',$.Clean,'-date',$.Date,'-prefix',$.Prefix,'-timeout','${local.worker_timeout}')"
    }
  }

  batch_states = {
    for stage, job in local.jobs : stage => merge({
      Type           = "Task"
      Resource       = "arn:aws:states:::batch:submitJob.sync"
      TimeoutSeconds = var.e2e ? 960 : 3900
      Catch          = local.failure
      ResultPath     = null
      Next           = job.next
      Parameters = {
        JobName       = "${var.name}-${stage}"
        JobDefinition = var.definition
        JobQueue      = var.queue
        ContainerOverrides = {
          "Command.$" = job.command
          Environment = concat([
            { Name = "RELEASE_IDS", "Value.$" = "States.JsonToString($.IDs)" },
            { Name = "BATCH_ENTERED", "Value.$" = "$$.State.EnteredTime" }
          ], stage == "Export" ? [{ Name = "ANALYTICS_ENTERED", "Value.$" = "$analyticsEntered" }] : [])
        }
      }
      # SubmitJob has no idempotency token.
    }, var.e2e ? {} : { Retry = local.retry })
  }

  states = merge(local.batch_states, {
    Prepare = {
      Type           = "Task"
      Resource       = "arn:aws:states:::lambda:invoke"
      TimeoutSeconds = 60
      Parameters     = { FunctionName = module.control["prepare"].arn, "Payload.$" = "$" }
      OutputPath     = "$.Payload"
      Retry          = local.retry
      Catch          = local.failure
      Next           = "Clean"
    }
    Analytics = {
      Type           = "Map"
      ItemsPath      = "$.SQL"
      Assign         = { "analyticsEntered.$" = "$$.State.EnteredTime" }
      MaxConcurrency = 1
      ResultPath     = null
      Catch          = local.failure
      Next           = "Export"
      ItemSelector = {
        "Database.$" = "$$.Map.Item.Value.Database"
        "Query.$"    = "$$.Map.Item.Value.Query"
        "Token.$"    = "States.UUID()"
      }
      ItemProcessor = {
        ProcessorConfig = { Mode = "INLINE" }
        StartAt         = "Athena"
        States = {
          Athena = {
            Type           = "Task"
            Resource       = "arn:aws:states:::athena:startQueryExecution.sync"
            TimeoutSeconds = var.e2e ? 180 : 900
            Retry          = local.retry
            ResultPath     = null
            End            = true
            Parameters = {
              "QueryString.$"        = "$.Query"
              "ClientRequestToken.$" = "$.Token"
              QueryExecutionContext  = { "Database.$" = "$.Database" }
              WorkGroup              = var.name
            }
          }
        }
      }
    }
    Publish = {
      Type    = "Choice"
      Choices = [{ Variable = "$.activate", BooleanEquals = true, Next = "Activate" }]
      Default = "Done"
    }
    Activate = {
      Type           = "Task"
      Resource       = "arn:aws:states:::lambda:invoke"
      TimeoutSeconds = 60
      Parameters = {
        FunctionName = module.control["activate"].arn
        Payload      = { "IDs.$" = "$.IDs", "prefix.$" = "$.Release", "expected.$" = "$.expected" }
      }
      Retry      = local.retry
      Catch      = local.failure
      ResultPath = null
      Next       = "Done"
    }
    Done   = { Type = "Pass", OutputPath = "$.Release", End = true }
    Failed = { Type = "Fail", Error = "ReleaseFailed" }
  })
}
