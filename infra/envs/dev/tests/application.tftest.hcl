mock_provider "aws" {
  override_during = plan
  mock_resource "aws_sfn_state_machine" {
    defaults = { arn = "arn:aws:states:eu-west-1:123456789012:stateMachine:iot-dev-test" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/test" }
  }
  mock_resource "aws_lambda_function" {
    defaults = { arn = "arn:aws:lambda:eu-west-1:123456789012:function:test", invoke_arn = "arn:aws:apigateway:eu-west-1:lambda:path/2015-03-31/functions/arn:aws:lambda:eu-west-1:123456789012:function:test/invocations" }
  }
  mock_resource "aws_apigatewayv2_api" {
    defaults = { execution_arn = "arn:aws:execute-api:eu-west-1:123456789012:abc" }
  }
  mock_resource "aws_cloudfront_function" {
    defaults = { arn = "arn:aws:cloudfront::123456789012:function/spa" }
  }
}

run "workflow" {
  command = plan
  module { source = "../../modules/workflow" }
  variables {
    e2e        = true
    name       = "iot-dev-test"
    account    = "123456789012"
    region     = "eu-west-1"
    bucket     = "iot-dev-test-data"
    results    = "iot-dev-test-results"
    database   = "iot_dev_test"
    queue      = "test"
    definition = "arn:aws:batch:eu-west-1:123456789012:job-definition/test:1"
    archive    = "tests/site/index.html"
  }
  assert {
    condition = (
      length(aws_scheduler_schedule.release) == 0 && length(aws_iam_role.scheduler) == 0 &&
      local.states.Prepare.Parameters.Payload["Execution.$"] == "$$.Execution.Id" &&
      local.states.Prepare.Next == "HasChanges" && local.states.HasChanges.Default == "Clean" &&
      local.states.HasChanges.Choices[0].Variable == "$.Skip" && local.states.HasChanges.Choices[0].Next == "Skipped" && local.states.Skipped.Type == "Succeed" &&
      local.controls.prepare.permissions[1] == { Action = ["s3:PutObject"], Resource = ["arn:aws:s3:::iot-dev-test-data/control/mqtt/frozen/*"] } &&
      local.controls.prepare.permissions[2].Condition.StringLike["s3:prefix"][1] == "raw/positions/v1/ingest_date=" &&
      local.controls.activate.permissions == [
        { Action = ["s3:GetObject"], Resource = ["arn:aws:s3:::iot-dev-test-data/work/*/published/*/manifest.json"] },
        { Action = ["s3:GetObject", "s3:PutObject"], Resource = ["arn:aws:s3:::iot-dev-test-data/published/active.json"] }
      ]
    )
    error_message = "Only activation can write the active release pointer."
  }
  assert {
    condition = (
      alltrue([for task in values(local.batch_states) : task.Parameters.ContainerOverrides.Environment[0]["Value.$"] == "States.JsonToString($.IDs)" && task.Parameters.ContainerOverrides.Environment[1]["Value.$"] == "$$.State.EnteredTime"]) &&
      local.states.Activate.Parameters.Payload["IDs.$"] == "$.IDs" &&
      output.removable &&
      aws_sfn_state_machine.release.type == "STANDARD" &&
      alltrue([for task in values(local.batch_states) : !can(task.Retry) && task.TimeoutSeconds == 960]) &&
      local.states.Analytics.ItemProcessor.States.Athena.TimeoutSeconds == 180 &&
      local.states.Analytics.MaxConcurrency == 1 &&
      local.states.Analytics.Next == "DropDatabase" &&
      local.states.DropDatabase.Next == "Export" &&
      local.states.Export.Next == "Publish" &&
      local.states.Export.Catch[0].Next == "BatchFailure" &&
      local.states.Publish.Default == "Done"
    )
    error_message = "Only promote a completed export. Historical runs must be able to skip promotion."
  }
  assert {
    condition = (
      local.states.Features.Next == "CreateDatabase" &&
      local.states.CreateDatabase.Catch[0].Next == "Failed" &&
      local.states.CreateDatabase.Next == "Analytics" &&
      local.states.Analytics.Catch[0].Next == "CleanupFailedSQL" &&
      local.states.CleanupFailedSQL.Parameters == local.states.DropDatabase.Parameters &&
      local.states.CleanupFailedSQL.Next == "Failed" &&
      local.states.CleanupFailedSQL.Catch[0].Next == "Failed" &&
      alltrue([for task in values(local.athena) : task.Retry[0].JitterStrategy == "FULL" && task.Retry[0].MaxAttempts == 3 && endswith(task.Parameters["ClientRequestToken.$"], ".Token")])
    )
    error_message = "Only clean up after successful CREATE. Failed SQL must never reach Export."
  }
  assert {
    condition = (
      strcontains(local.states.Clean.Parameters.ContainerOverrides["Command.$"], "'-resume'") &&
      alltrue([for task in [local.states.Prepare, local.states.Activate] :
        task.Retry[0].MaxAttempts == 3 && task.Retry[0].JitterStrategy == "FULL" &&
        alltrue([for code in task.Retry[0].ErrorEquals : startswith(code, "Lambda.")]) &&
        task.Catch[0].Next == "InvalidData" && task.Catch[1].Next == "Conflict"
      ]) &&
      local.states.InvalidData == { Type = "Fail", Error = "DataError" } &&
      local.states.Conflict == { Type = "Fail", Error = "ConflictError" } &&
      local.states.BatchFailure.Choices[0].Next == "InvalidData" &&
      strcontains(local.states.BatchFailure.Choices[0].Condition, "20") &&
      local.states.BatchFailure.Choices[1].Next == "Conflict" &&
      strcontains(local.states.BatchFailure.Choices[1].Condition, "21") &&
      local.states.BatchFailure.Default == "Failed"
    )
    error_message = "Never retry data errors or conflicts."
  }
}

run "workflow_standard" {
  command = plan
  module { source = "../../modules/workflow" }
  variables {
    schedule   = { minutes = 60, end = "2028-01-01T00:00:00Z" }
    name       = "iot-dev-test"
    account    = "123456789012"
    region     = "eu-west-1"
    bucket     = "iot-dev-test-data"
    results    = "iot-dev-test-results"
    database   = "iot_dev_test"
    queue      = "test"
    definition = "arn:aws:batch:eu-west-1:123456789012:job-definition/test:1"
    archive    = "tests/site/index.html"
  }
  assert {
    condition = (
      output.removable && aws_scheduler_schedule.release[0].schedule_expression == "rate(60 minutes)" &&
      aws_scheduler_schedule.release[0].end_date == var.schedule.end &&
      aws_scheduler_schedule.release[0].target[0].arn == output.arn &&
      jsondecode(aws_scheduler_schedule.release[0].target[0].input) == { freeze = { cutoff = "<aws.scheduler.scheduled-time>" }, activate = true } &&
      jsondecode(aws_iam_role_policy.scheduler[0].policy).Statement[0] == { Effect = "Allow", Action = "states:StartExecution", Resource = output.arn }
    )
    error_message = "Bound automatic starts to this workflow and dev lifetime."
  }
  assert {
    condition     = alltrue([for task in values(local.batch_states) : !can(task.Retry) && task.Catch[0].Next == "BatchFailure"])
    error_message = "An ambiguous SubmitJob must not start another worker."
  }
}

run "api" {
  command = plan
  module { source = "../../modules/api" }
  variables {
    e2e     = true
    name    = "iot-dev-test"
    bucket  = "iot-dev-test-data"
    archive = "tests/site/index.html"
    issuer  = "https://example.org"
    client  = "test"
  }
  assert {
    condition = (
      local.endpoints.active.reads == [] &&
      local.endpoints.device.reads == ["devices", "gps"] &&
      [for key, route in local.endpoints : key if contains(route.reads, "gps")] == ["device"] &&
      [for key, route in local.endpoints : key if contains(route.reads, "aggregate")] == ["groups", "population", "workspace"]
    )
    error_message = "Keep the pointer, aggregate indexes and GPS reads isolated by handler."
  }
  assert {
    condition = (
      module.operation["active"].memory == 256 &&
      module.operation["workspace"].memory == 1024 &&
      alltrue([for fn in module.operation : fn.memory <= 1024]) &&
      !aws_apigatewayv2_stage.dev.default_route_settings[0].detailed_metrics_enabled &&
      output.protected &&
      length(output.routes) == length(aws_lambda_permission.api) &&
      endswith(aws_lambda_permission.api["device"].source_arn, "/GET/api/v1/devices/*") &&
      contains(aws_apigatewayv2_route.fn["device"].authorization_scopes, "sentinel/devices")
    )
    error_message = "JWT, permissions and removable resources for each handler."
  }
}

run "auth" {
  command = plan
  module { source = "../../modules/auth" }
  variables {
    name   = "iot-dev-test"
    region = "eu-west-1"
    domain = "example.org"
  }
  assert {
    condition = (
      output.removable &&
      !aws_cognito_user_pool_client.spa.generate_secret &&
      aws_cognito_user_pool.dev.admin_create_user_config[0].allow_admin_create_user_only
    )
    error_message = "Invite only. Never embed a client secret."
  }
}

run "site" {
  command = plan
  module { source = "../../modules/frontend" }
  variables {
    name   = "iot-dev-test"
    api    = "example.org"
    client = "client"
    login  = "https://example.org"
    dist   = "tests/site"
  }
  assert {
    condition = (
      aws_s3_object.site["index.html"].content_type == "text/html" &&
      aws_s3_object.site["index.html"].cache_control == "no-store" &&
      aws_s3_object.config.cache_control == "no-store"
    )
    error_message = "Always reload the HTML entry point and login configuration."
  }
  assert {
    condition = (
      output.removable &&
      output.api_uncached &&
      aws_cloudfront_distribution.site.ordered_cache_behavior[0].path_pattern == "/api/*" &&
      aws_cloudfront_origin_access_control.site.signing_behavior == "always"
    )
    error_message = "Private, removable SPA and uncached API."
  }
}
