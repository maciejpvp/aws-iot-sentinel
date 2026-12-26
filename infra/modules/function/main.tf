variable "name" { type = string }
variable "handler" { type = string }
variable "archive" { type = string }
variable "memory" { type = number }
variable "timeout" { type = number }
variable "environment" { type = map(string) }
variable "permissions" { type = list(object({ Action = list(string), Resource = list(string), Condition = optional(map(map(list(string)))) })) }

resource "aws_cloudwatch_log_group" "fn" {
  name                        = "/aws/lambda/${var.name}"
  retention_in_days           = 1
  skip_destroy                = false
  deletion_protection_enabled = false
}

resource "aws_iam_role" "fn" {
  name                  = var.name
  force_detach_policies = true
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "fn" {
  name = "invoke"
  role = aws_iam_role.fn.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat(
      [{
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.fn.arn}:*"
      }],
      [for permission in var.permissions : merge({ for k, v in permission : k => v if v != null }, { Effect = "Allow" })]
    )
  })
}

resource "aws_lambda_function" "fn" {
  function_name    = var.name
  filename         = var.archive
  source_code_hash = filebase64sha256(var.archive)
  role             = aws_iam_role.fn.arn
  handler          = "bootstrap"
  runtime          = "provided.al2023"
  architectures    = ["arm64"]
  memory_size      = var.memory
  timeout          = var.timeout
  skip_destroy     = false

  environment {
    variables = merge(var.environment, { HANDLER = var.handler })
  }

  depends_on = [aws_iam_role_policy.fn]
}

output "memory" { value = aws_lambda_function.fn.memory_size }
output "arn" { value = aws_lambda_function.fn.arn }
output "invoke" { value = aws_lambda_function.fn.invoke_arn }
output "name" { value = aws_lambda_function.fn.function_name }
output "removable" {
  value = (
    aws_iam_role.fn.force_detach_policies &&
    !aws_lambda_function.fn.skip_destroy &&
    !aws_cloudwatch_log_group.fn.skip_destroy &&
    !aws_cloudwatch_log_group.fn.deletion_protection_enabled
  )
}
output "log_group" { value = aws_cloudwatch_log_group.fn.name }
