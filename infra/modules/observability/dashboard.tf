resource "aws_cloudwatch_dashboard" "release" {
  count          = var.application == null ? 0 : 1
  dashboard_name = var.name
  dashboard_body = jsonencode({
    start = "-PT24H"
    widgets = concat(
      [for i, widget in [
        {
          title   = "Workflow"
          metrics = [for m in concat(values(local.workflow_metrics), ["ExecutionsSucceeded"]) : ["AWS/States", m, "StateMachineArn", var.application.workflow]]
          stat    = "Sum"
        },
        {
          title   = "HTTP errors"
          metrics = [for m in ["4xx", "5xx"] : ["AWS/ApiGateway", m, "ApiId", var.application.api_id]]
          stat    = "Sum"
        },
        {
          title   = "HTTP p95 (ms)"
          metrics = [["AWS/ApiGateway", "Latency", "ApiId", var.application.api_id]]
          stat    = "p95"
        }
        ] : {
        type       = "metric", x = i * 8, y = 0, width = 8, height = 6
        properties = merge(widget, { region = var.region, period = 300 })
      }],
      [for i, widget in [
        {
          title = "Stages and Batch wait (ms)"
          query = <<-QUERY
            SOURCE '${var.application.worker_log}' | SOURCE '${var.application.prepare_log}' | SOURCE '${var.application.activate_log}'
            | filter ispresent(duration_ms)
            | sort @timestamp desc
            | display @timestamp, run_id, release_id, attempt_id, stage, result, duration_ms, batch_wait_ms
          QUERY
        },
        {
          title = "Clean balance"
          query = <<-QUERY
            SOURCE '${var.application.worker_log}'
            | filter ispresent(raw)
            | fields raw - clean - rejected - duplicates as delta
            | sort @timestamp desc
            | display run_id, release_id, attempt_id, raw, clean, rejected, duplicates, delta, low_accuracy
          QUERY
        },
        {
          title = "Last activation age (seconds)"
          query = <<-QUERY
            SOURCE '${var.application.activate_log}'
            | filter published = true
            | sort @timestamp desc
            | limit 1
            | fields run_id, release_id, attempt_id, now() - toMillis(@timestamp)/1000 as age_s
          QUERY
        }
        ] : {
        type       = "log", x = 0, y = 6 + i * 6, width = 24, height = 6
        properties = merge(widget, { region = var.region, view = "table" })
      }],
      [for input in var.ingestion[*] : {
        type = "metric", x = 0, y = 24, width = 24, height = 6
        properties = {
          region = var.region, title = "Ingestion", period = 60
          metrics = [
            ["AWS/IoT", "Failure", "RuleName", input.rule, "ActionType", "Firehose", { stat = "Sum" }],
            ["AWS/Firehose", "DeliveryToS3.DataFreshness", "DeliveryStreamName", input.stream, { stat = "Maximum", yAxis = "right" }]
          ]
        }
      }]
    )
  })
}
