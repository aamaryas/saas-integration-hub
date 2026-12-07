output "api_gateway_url" {
  description = "Public HTTPS URL of the AWS HTTP API Gateway + Lambda backend proxy"
  value       = aws_apigatewayv2_api.http_api.api_endpoint
}

output "s3_bucket_name" {
  description = "S3 bucket storing archived JSON payloads"
  value       = aws_s3_bucket.payload_archive.bucket
}

output "dynamodb_table_name" {
  description = "DynamoDB table storing execution logs"
  value       = aws_dynamodb_table.executions.name
}

output "secret_name" {
  description = "Secrets Manager secret name holding the n8n webhook URL"
  value       = aws_secretsmanager_secret.n8n_webhook_url.name
}

output "lambda_function_name" {
  description = "AWS Lambda function name"
  value       = aws_lambda_function.backend.function_name
}

output "cloudwatch_dashboard_name" {
  description = "CloudWatch Dashboard name"
  value       = aws_cloudwatch_dashboard.main.dashboard_name
}
