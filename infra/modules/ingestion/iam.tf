resource "aws_iot_policy" "device" {
  for_each = var.devices
  name     = aws_iot_thing.device[each.key].name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "iot:Connect", Resource = "${local.iot}:client/${each.key}" },
      { Effect = "Allow", Action = "iot:Publish", Resource = "${local.iot}:topic/phones/${each.key}/positions" }
    ]
  })
}

resource "aws_iot_policy_attachment" "device" {
  for_each = var.devices
  policy   = aws_iot_policy.device[each.key].name
  target   = each.value
}

resource "aws_iam_role" "delivery" {
  for_each = {
    iot = {
      StringEquals = { "aws:SourceAccount" = var.account }
      ArnEquals    = { "aws:SourceArn" = "${local.iot}:rule/${local.rule}" }
    }
    firehose = {
      StringEquals = { "sts:ExternalId" = var.account }
    }
  }

  name                  = "${var.name}-${each.key}"
  force_detach_policies = true
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "${each.key}.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = each.value
    }]
  })
}

resource "aws_iam_role_policy" "firehose" {
  name = "delivery"
  role = aws_iam_role.delivery["firehose"].name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetBucketLocation", "s3:ListBucket", "s3:ListBucketMultipartUploads"]
        Resource = local.raw
      },
      {
        Effect   = "Allow"
        Action   = ["s3:AbortMultipartUpload", "s3:GetObject", "s3:PutObject"]
        Resource = ["${local.raw}/raw/positions/v1/ingest_date=*/mqtt/*", "${local.raw}/errors/firehose/*"]
      }
    ]
  })
}

resource "aws_iam_role_policy" "iot" {
  name = "delivery"
  role = aws_iam_role.delivery["iot"].name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "firehose:PutRecord", Resource = aws_kinesis_firehose_delivery_stream.raw.arn },
      { Effect = "Allow", Action = "s3:PutObject", Resource = "${local.raw}/errors/iot/*" }
    ]
  })
}
