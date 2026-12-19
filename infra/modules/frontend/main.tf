variable "name" { type = string }
variable "api" { type = string }
variable "login" { type = string }
variable "client" { type = string }
variable "dist" { type = string }
resource "aws_s3_bucket" "site" {
  bucket              = "${var.name}-site"
  force_destroy       = true
  object_lock_enabled = false
}
resource "aws_s3_bucket_public_access_block" "site" {
  bucket                  = aws_s3_bucket.site.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_cloudfront_origin_access_control" "site" {
  name                              = var.name
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}
resource "aws_cloudfront_function" "spa" {
  name    = var.name
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = <<-JS
 function handler(event) {
   var r = event.request;
   if (r.uri.split('/').pop().indexOf('.') < 0) r.uri = '/index.html';
   return r;
 }
 JS
}
data "aws_cloudfront_cache_policy" "off" { name = "Managed-CachingDisabled" }
data "aws_cloudfront_cache_policy" "assets" { name = "Managed-CachingOptimized" }
data "aws_cloudfront_origin_request_policy" "api" { name = "Managed-AllViewerExceptHostHeader" }
resource "aws_cloudfront_distribution" "site" {
  enabled          = true
  comment          = var.name
  retain_on_delete = false
  price_class      = "PriceClass_100"
  origin {
    domain_name              = aws_s3_bucket.site.bucket_regional_domain_name
    origin_id                = "site"
    origin_access_control_id = aws_cloudfront_origin_access_control.site.id
  }
  origin {
    domain_name = var.api
    origin_id   = "api"
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }
  default_cache_behavior {
    target_origin_id       = "site"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = data.aws_cloudfront_cache_policy.off.id
    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.spa.arn
    }
  }
  ordered_cache_behavior {
    path_pattern             = "/api/*"
    target_origin_id         = "api"
    viewer_protocol_policy   = "https-only"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.off.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.api.id
  }
  ordered_cache_behavior {
    path_pattern           = "/assets/*"
    target_origin_id       = "site"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = data.aws_cloudfront_cache_policy.assets.id
    compress               = true
  }
  restrictions {
    geo_restriction { restriction_type = "none" }
  }
  viewer_certificate { cloudfront_default_certificate = true }
  lifecycle {
    precondition {
      condition     = fileexists("${var.dist}/index.html")
      error_message = "Build the dashboard before planning application=true."
    }
  }
}
resource "aws_s3_bucket_policy" "site" {
  bucket     = aws_s3_bucket.site.id
  policy     = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "cloudfront.amazonaws.com" }, Action = "s3:GetObject", Resource = "${aws_s3_bucket.site.arn}/*", Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.site.arn } } }] })
  depends_on = [aws_s3_bucket_public_access_block.site]
}
resource "aws_s3_object" "site" {
  for_each      = fileset(var.dist, "**")
  force_destroy = true
  bucket        = aws_s3_bucket.site.id
  key           = each.key
  source        = "${var.dist}/${each.key}"
  source_hash   = filesha256("${var.dist}/${each.key}")
  content_type  = lookup({ html = "text/html", js = "text/javascript", css = "text/css", svg = "image/svg+xml", woff2 = "font/woff2", png = "image/png" }, element(reverse(split(".", each.key)), 0), "application/octet-stream")
  cache_control = startswith(each.key, "assets/") ? "public,max-age=31536000,immutable" : "no-store"
}
resource "aws_s3_object" "config" {
  force_destroy = true
  bucket        = aws_s3_bucket.site.id
  key           = "auth.json"
  content       = jsonencode({ login = var.login, client = var.client })
  content_type  = "application/json"
  cache_control = "no-store"
}
output "domain" { value = aws_cloudfront_distribution.site.domain_name }
output "removable" { value = aws_s3_object.config.force_destroy && alltrue([for f in aws_s3_object.site : f.force_destroy]) && aws_s3_bucket.site.force_destroy && !aws_cloudfront_distribution.site.retain_on_delete && aws_s3_bucket_public_access_block.site.restrict_public_buckets }
output "api_uncached" { value = aws_cloudfront_distribution.site.ordered_cache_behavior[0].cache_policy_id == data.aws_cloudfront_cache_policy.off.id }
