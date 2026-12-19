variable "name" { type = string }
variable "region" { type = string }
variable "domain" { type = string }
resource "aws_cognito_user_pool" "dev" {
  name                = var.name
  deletion_protection = "INACTIVE"
  admin_create_user_config { allow_admin_create_user_only = true }
}
resource "aws_cognito_user_pool_domain" "dev" {
  domain       = var.name
  user_pool_id = aws_cognito_user_pool.dev.id
}
resource "aws_cognito_user_group" "role" {
  for_each     = toset(["analysts", "devices"])
  user_pool_id = aws_cognito_user_pool.dev.id
  name         = each.key
}
resource "aws_cognito_resource_server" "api" {
  identifier   = "sentinel"
  name         = var.name
  user_pool_id = aws_cognito_user_pool.dev.id
  scope {
    scope_name        = "analytics"
    scope_description = "Read aggregate analysis"
  }
  scope {
    scope_name        = "devices"
    scope_description = "Read pinned synthetic devices"
  }
}
resource "aws_cognito_user_pool_client" "spa" {
  name                                 = var.name
  user_pool_id                         = aws_cognito_user_pool.dev.id
  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = concat(["openid"], tolist(aws_cognito_resource_server.api.scope_identifiers))
  supported_identity_providers         = ["COGNITO"]
  callback_urls                        = ["https://${var.domain}/"]
  logout_urls                          = ["https://${var.domain}/"]
  prevent_user_existence_errors        = "ENABLED"
  enable_token_revocation              = true
}
output "issuer" { value = "https://${aws_cognito_user_pool.dev.endpoint}" }
output "client" { value = aws_cognito_user_pool_client.spa.id }
output "login" { value = "https://${aws_cognito_user_pool_domain.dev.domain}.auth.${var.region}.amazoncognito.com" }
output "pool" { value = aws_cognito_user_pool.dev.id }
output "removable" { value = aws_cognito_user_pool.dev.deletion_protection == "INACTIVE" }
