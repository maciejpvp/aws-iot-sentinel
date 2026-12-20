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

resource "aws_s3_bucket_policy" "site" {
  bucket = aws_s3_bucket_public_access_block.site.bucket
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.site.arn}/*"
      Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.site.arn } }
    }]
  })
}

locals {
  content_types = {
    html  = "text/html"
    js    = "text/javascript"
    css   = "text/css"
    svg   = "image/svg+xml"
    woff2 = "font/woff2"
    png   = "image/png"
  }
  files = {
    for path in fileset(var.dist, "**") : path => {
      source        = "${var.dist}/${path}"
      content_type  = lookup(local.content_types, element(split(".", path), -1), "application/octet-stream")
      cache_control = startswith(path, "assets/") ? "public,max-age=31536000,immutable" : "no-store"
    }
  }
}

resource "aws_s3_object" "site" {
  for_each      = local.files
  force_destroy = true
  bucket        = aws_s3_bucket.site.id
  key           = each.key
  source        = each.value.source
  source_hash   = filesha256(each.value.source)
  content_type  = each.value.content_type
  cache_control = each.value.cache_control
}

resource "aws_s3_object" "config" {
  force_destroy = true
  bucket        = aws_s3_bucket.site.id
  key           = "auth.json"
  content       = jsonencode({ login = var.login, client = var.client })
  content_type  = "application/json"
  cache_control = "no-store"
}
