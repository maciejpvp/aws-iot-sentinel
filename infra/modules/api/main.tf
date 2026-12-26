variable "name" { type = string }
variable "bucket" { type = string }
variable "archive" { type = string }
variable "issuer" { type = string }
variable "client" { type = string }
variable "e2e" {
  type    = bool
  default = false
}

locals {
  endpoints = jsondecode(file("${path.module}/../../../contracts/v1/endpoints.json"))
  routes    = { for key, route in local.endpoints : key => "${route.method} ${route.endpoint}" }
  published = "arn:aws:s3:::${var.bucket}/work/*/published/*"
  objects = {
    devices   = "${local.published}/devices.v1.gob"
    aggregate = "${local.published}/aggregate.v1.gob"
    gps       = "${local.published}/gps/*"
  }
}

resource "aws_apigatewayv2_api" "api" {
  name          = var.name
  protocol_type = "HTTP"

  lifecycle {
    precondition {
      condition = length(distinct([
        for route in values(local.routes) : replace(route, "/[{][^}]+[}]/", "{}")
      ])) == length(local.routes)
      error_message = "Route patterns must be unique, including paths with renamed parameters."
    }
    precondition {
      condition = alltrue([for key, route in local.endpoints : (
        key == route.handler && can(regex("^[a-z][a-z0-9-]{0,14}$", key)) &&
        startswith(route.endpoint, "/api/v1/") && contains(["GET", "POST"], route.method) &&
        route.memory >= 128 && route.memory <= 10240 &&
        route.timeout >= 1 && route.timeout <= 29
      )])
      error_message = "Each API route needs a matching handler and bounded memory and timeout."
    }
    precondition {
      condition = alltrue([for route in local.endpoints : (
        length(route.scopes) == 1 &&
        contains(["sentinel/analytics", "sentinel/devices"], route.scopes[0]) &&
        (!contains(route.reads, "gps") || route.scopes[0] == "sentinel/devices")
      )])
      error_message = "Each route requires one supported JWT scope. GPS requires sentinel/devices."
    }
  }
}

resource "aws_apigatewayv2_stage" "dev" {
  api_id      = aws_apigatewayv2_api.api.id
  name        = "$default"
  auto_deploy = true
  default_route_settings {
    throttling_burst_limit   = 20
    throttling_rate_limit    = 10
    detailed_metrics_enabled = false
  }
}

resource "aws_apigatewayv2_authorizer" "jwt" {
  api_id           = aws_apigatewayv2_api.api.id
  name             = var.name
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]
  jwt_configuration {
    issuer   = var.issuer
    audience = [var.client]
  }
}

module "operation" {
  for_each    = local.endpoints
  source      = "../function"
  name        = "${var.name}-${each.key}"
  archive     = var.archive
  handler     = each.value.handler
  memory      = var.e2e ? min(each.value.memory, 1024) : each.value.memory
  timeout     = each.value.timeout
  environment = { BUCKET = var.bucket }
  permissions = [{
    Action = ["s3:GetObject"]
    Resource = concat(
      ["arn:aws:s3:::${var.bucket}/published/active.json"],
      [for object in each.value.reads : local.objects[object]]
    )
  }]
}

resource "aws_apigatewayv2_integration" "fn" {
  for_each               = local.endpoints
  api_id                 = aws_apigatewayv2_api.api.id
  integration_type       = "AWS_PROXY"
  integration_method     = "POST"
  integration_uri        = module.operation[each.key].invoke
  payload_format_version = "2.0"
  timeout_milliseconds   = 30000
}

resource "aws_apigatewayv2_route" "fn" {
  for_each             = local.endpoints
  api_id               = aws_apigatewayv2_api.api.id
  route_key            = local.routes[each.key]
  target               = "integrations/${aws_apigatewayv2_integration.fn[each.key].id}"
  authorization_type   = "JWT"
  authorizer_id        = aws_apigatewayv2_authorizer.jwt.id
  authorization_scopes = each.value.scopes
}

resource "aws_lambda_permission" "api" {
  for_each      = local.endpoints
  function_name = module.operation[each.key].name
  action        = "lambda:InvokeFunction"
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.api.execution_arn}/$default/${each.value.method}${replace(each.value.endpoint, "/[{][^}]+[}]/", "*")}"
}

output "domain" { value = trimprefix(aws_apigatewayv2_api.api.api_endpoint, "https://") }
output "protected" {
  value = alltrue([for key, route in aws_apigatewayv2_route.fn : (
    route.authorization_type == "JWT" &&
    length(route.authorization_scopes) == 1 &&
    module.operation[key].removable
  )])
}
output "routes" { value = local.routes }
output "id" { value = aws_apigatewayv2_api.api.id }
