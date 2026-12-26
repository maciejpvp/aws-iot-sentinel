locals {
  backoff = {
    IntervalSeconds = 3
    MaxAttempts     = 3
    BackoffRate     = 2
    JitterStrategy  = "FULL"
  }
  lambda_retry = [merge(local.backoff, {
    ErrorEquals = [
      "Lambda.ServiceException", "Lambda.AWSLambdaException",
      "Lambda.SdkClientException", "Lambda.TooManyRequestsException"
    ]
  })]
  failure = [{ ErrorEquals = ["States.ALL"], ResultPath = null, Next = "Failed" }]
  permanent_errors = [
    { exit = 20, error = "DataError", next = "InvalidData" },
    { exit = 21, error = "ConflictError", next = "Conflict" },
  ]
  control_failure = concat([
    for failure in local.permanent_errors :
    { ErrorEquals = [failure.error], ResultPath = null, Next = failure.next }
  ], local.failure)

  athena = {
    for name, path in { Create = "$.Create", Query = "$", Drop = "$.Drop" } : name => {
      Type                     = "Task"
      Resource                 = "arn:aws:states:::athena:startQueryExecution.sync"
      TimeoutSeconds           = var.e2e ? 180 : 900
      Retry = [merge(local.backoff, {
        ErrorEquals = ["Athena.TooManyRequestsException", "Athena.InternalServerException"]
      })]
      ResultPath = null
      Parameters = {
        "QueryString.$"        = "${path}.Query"
        "ClientRequestToken.$" = "${path}.Token"
        QueryExecutionContext  = { "Database.$" = "${path}.Database" }
        WorkGroup              = var.name
      }
    }
  }

  worker_timeout = var.e2e ? "14m" : "55m"
  jobs = {
    Clean = {
      next    = "Features"
      command = "States.Array('-bucket','${var.bucket}','-resume','-job',$.job,'-database','${var.database}','-table','positions','-timeout','${local.worker_timeout}')"
    }
    Features = {
      next    = "CreateDatabase"
      command = "States.Array('-bucket','${var.bucket}','-stage','features','-job',$.Clean,'-date',$.Date,'-prefix',States.Format('{}/features',$.Prefix),'-timeout','${local.worker_timeout}')"
    }
    Export = {
      next    = "Publish"
      command = "States.Array('-bucket','${var.bucket}','-stage','export','-job',$.Clean,'-date',$.Date,'-prefix',$.Prefix,'-timeout','${local.worker_timeout}')"
    }
  }

  batch_states = {
    for stage, job in local.jobs : stage => {
      Type           = "Task"
      Resource       = "arn:aws:states:::batch:submitJob.sync"
      TimeoutSeconds = var.e2e ? 960 : 3900
      Catch          = [{ ErrorEquals = ["States.ALL"], ResultPath = "$", Next = "BatchFailure" }]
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
    }
  }

  states = merge(local.batch_states, {
    for failure in local.permanent_errors : failure.next => { Type = "Fail", Error = failure.error }
    }, {
    Prepare = {
      Type           = "Task"
      Resource       = "arn:aws:states:::lambda:invoke"
      TimeoutSeconds = 60
      Parameters     = { FunctionName = module.control["prepare"].arn, Payload = { "Input.$" = "$", "Execution.$" = "$$.Execution.Id" } }
      OutputPath     = "$.Payload"
      Retry          = local.lambda_retry
      Catch          = local.control_failure
      Next           = "HasChanges"
    }
    HasChanges = {
      Type    = "Choice"
      Choices = [{ Variable = "$.Skip", BooleanEquals = true, Next = "Skipped" }]
      Default = "Clean"
    }
    Skipped = {
      Type = "Succeed"
    }
    # SubmitJob has no idempotency token. Unknown outcomes require reconciliation.
    BatchFailure = {
      Type          = "Choice"
      QueryLanguage = "JSONata"
      Choices = [for failure in local.permanent_errors : {
        Condition = "{% $contains(($exists($states.input.Cause) ? $states.input.Cause : ''), /[\"']ExitCode[\"']\\s*:\\s*${failure.exit}\\b/i) %}"
        Next      = failure.next
      }]
      Default = "Failed"
    }
    # Only a successful CREATE grants ownership of this attempt's database.
    CreateDatabase = merge(local.athena.Create, {
      Catch = local.failure
      Next  = "Analytics"
    })
    Analytics = {
      Type           = "Map"
      ItemsPath      = "$.SQL"
      Assign         = { "analyticsEntered.$" = "$$.State.EnteredTime" }
      MaxConcurrency = 1
      ResultPath     = null
      Catch          = [{ ErrorEquals = ["States.ALL"], ResultPath = null, Next = "CleanupFailedSQL" }]
      Next           = "DropDatabase"
      ItemProcessor = {
        ProcessorConfig = { Mode = "INLINE" }
        StartAt         = "Athena"
        States          = { Athena = merge(local.athena.Query, { End = true }) }
      }
    }
    DropDatabase     = merge(local.athena.Drop, { Catch = local.failure, Next = "Export" })
    CleanupFailedSQL = merge(local.athena.Drop, { Catch = local.failure, Next = "Failed" })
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
      Retry      = local.lambda_retry
      Catch      = local.control_failure
      ResultPath = null
      Next       = "Done"
    }
    Done   = { Type = "Pass", OutputPath = "$.Release", End = true }
    Failed = { Type = "Fail", Error = "ReleaseFailed" }
  })
}
