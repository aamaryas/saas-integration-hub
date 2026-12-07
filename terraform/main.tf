terraform {
  required_version = ">= 1.5.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.4"
    }
  }
}

provider "aws" {
  region  = var.aws_region
  profile = var.aws_profile
}

data "aws_caller_identity" "current" {}

# 1. Amazon S3 Bucket for Payload Archiving (Private + SSE-S3)
resource "aws_s3_bucket" "payload_archive" {
  bucket        = "${var.project_prefix}-archive-${data.aws_caller_identity.current.account_id}"
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "payload_archive" {
  bucket                  = aws_s3_bucket.payload_archive.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "payload_archive" {
  bucket = aws_s3_bucket.payload_archive.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# 2. Amazon DynamoDB Table for Execution Logs (PAY_PER_REQUEST)
resource "aws_dynamodb_table" "executions" {
  name         = "${var.project_prefix}-executions"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }
}

# 3. AWS Secrets Manager Secret for n8n Webhook URL
resource "aws_secretsmanager_secret" "n8n_webhook_url" {
  name                    = "${var.project_prefix}/n8n-webhook-url"
  recovery_window_in_days = 0
}

resource "aws_secretsmanager_secret_version" "n8n_webhook_url" {
  secret_id     = aws_secretsmanager_secret.n8n_webhook_url.id
  secret_string = var.n8n_webhook_url
}

# 4. Least-Privilege IAM Role & Policy for Lambda Backend Proxy
data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "backend_lambda_role" {
  name               = "${var.project_prefix}-lambda-role"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

data "aws_iam_policy_document" "backend_least_privilege" {
  statement {
    sid       = "AllowCloudWatchLogs"
    actions   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["arn:aws:logs:${var.aws_region}:${data.aws_caller_identity.current.account_id}:log-group:/aws/lambda/${var.project_prefix}-backend:*"]
  }

  statement {
    sid       = "AllowS3PayloadArchive"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.payload_archive.arn}/payloads/*"]
  }

  statement {
    sid       = "AllowDynamoDBExecutions"
    actions   = ["dynamodb:PutItem", "dynamodb:Scan", "dynamodb:GetItem"]
    resources = [aws_dynamodb_table.executions.arn]
  }

  statement {
    sid       = "AllowReadWebhookSecret"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [aws_secretsmanager_secret.n8n_webhook_url.arn]
  }
}

resource "aws_iam_role_policy" "backend_least_privilege" {
  name   = "${var.project_prefix}-least-privilege"
  role   = aws_iam_role.backend_lambda_role.id
  policy = data.aws_iam_policy_document.backend_least_privilege.json
}

# 5. AWS Lambda + HTTP API Gateway v2 (Auto-Scaling Serverless Proxy)
data "archive_file" "backend_zip" {
  type        = "zip"
  source_dir  = "${path.module}/../backend"
  output_path = "${path.module}/.terraform-backend.zip"
  excludes    = [".env", "test.js", "Dockerfile", ".dockerignore"]
}

resource "aws_lambda_function" "backend" {
  function_name    = "${var.project_prefix}-backend"
  role             = aws_iam_role.backend_lambda_role.arn
  handler          = "lambda.handler"
  runtime          = "nodejs20.x"
  filename         = data.archive_file.backend_zip.output_path
  source_code_hash = data.archive_file.backend_zip.output_base64sha256
  timeout          = 30
  memory_size      = 512

  environment {
    variables = {
      USE_AWS_SERVICES      = "true"
      S3_BUCKET_NAME        = aws_s3_bucket.payload_archive.bucket
      DYNAMODB_TABLE_NAME   = aws_dynamodb_table.executions.name
      N8N_WEBHOOK_SECRET_ID = aws_secretsmanager_secret.n8n_webhook_url.name
      ALLOWED_ORIGIN        = "*"
    }
  }
}

resource "aws_apigatewayv2_api" "http_api" {
  name          = "${var.project_prefix}-api"
  protocol_type = "HTTP"

  cors_configuration {
    allow_origins = ["*"]
    allow_methods = ["GET", "POST", "OPTIONS"]
    allow_headers = ["Content-Type", "Authorization"]
  }
}

resource "aws_apigatewayv2_integration" "lambda" {
  api_id                 = aws_apigatewayv2_api.http_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.backend.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "proxy" {
  api_id    = aws_apigatewayv2_api.http_api.id
  route_key = "$default"
  target    = "integrations/${aws_apigatewayv2_integration.lambda.id}"
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.http_api.id
  name        = "$default"
  auto_deploy = true
}

resource "aws_lambda_permission" "api_gw" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.backend.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http_api.execution_arn}/*/*"
}

# 6. Amazon CloudWatch Dashboard & 5xx Metric Alarm
resource "aws_sns_topic" "alerts" {
  name = "${var.project_prefix}-alerts"
}

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

resource "aws_cloudwatch_metric_alarm" "api_5xx_alarm" {
  alarm_name          = "${var.project_prefix}-5xx-errors"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 1
  metric_name         = "5xx"
  namespace           = "AWS/ApiGateway"
  period              = 300
  statistic           = "Sum"
  threshold           = 5
  alarm_description   = "Triggers when HTTP API Gateway returns more than 5 5xx errors in 5 minutes."
  alarm_actions       = [aws_sns_topic.alerts.arn]

  dimensions = {
    ApiId = aws_apigatewayv2_api.http_api.id
  }
}

resource "aws_cloudwatch_dashboard" "main" {
  dashboard_name = "${var.project_prefix}-telemetry"
  dashboard_body = jsonencode({
    widgets = [
      {
        type   = "metric"
        x      = 0
        y      = 0
        width  = 12
        height = 6
        properties = {
          title   = "API Gateway Requests & 5xx Errors"
          region  = var.aws_region
          metrics = [
            ["AWS/ApiGateway", "Count", "ApiId", aws_apigatewayv2_api.http_api.id],
            [".", "5xx", ".", "."]
          ]
        }
      },
      {
        type   = "metric"
        x      = 12
        y      = 0
        width  = 12
        height = 6
        properties = {
          title   = "Lambda Invocations, Concurrent Executions & Duration"
          region  = var.aws_region
          metrics = [
            ["AWS/Lambda", "Invocations", "FunctionName", aws_lambda_function.backend.function_name],
            [".", "ConcurrentExecutions", ".", "."],
            [".", "Duration", ".", ".", { stat = "p95" }]
          ]
        }
      }
    ]
  })
}
