mock_provider "aws" {
  override_during = plan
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
      local.controls.prepare.permissions == [
        { Action = ["s3:GetObject"], Resource = ["arn:aws:s3:::iot-dev-test-data/control/*"] }
      ] &&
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
      local.states.Analytics.Next == "Export" &&
      local.states.Export.Next == "Publish" &&
      local.states.Export.Catch[0].Next == "Failed" &&
      local.states.Publish.Default == "Done"
    )
    error_message = "Only promote a completed export. Historical runs must be able to skip promotion."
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
