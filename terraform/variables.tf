variable "aws_region" {
  description = "AWS Region for all resources"
  type        = string
  default     = "us-east-1"
}

variable "aws_profile" {
  description = "AWS CLI named profile (defaults to AWS_PROFILE environment variable when null)"
  type        = string
  default     = null
}

variable "project_prefix" {
  description = "Resource naming prefix"
  type        = string
  default     = "saas-hub"
}

variable "n8n_webhook_url" {
  description = "Production n8n webhook URL stored in AWS Secrets Manager"
  type        = string
  sensitive   = true
}

variable "alert_email" {
  description = "Email address for CloudWatch SNS alarm notifications"
  type        = string
}
