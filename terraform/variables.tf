variable "project_id" {
  description = "Google Cloud Project ID"
  type        = string
}

variable "region" {
  description = "Google Cloud Region for Cloud Run, GCS, and Firestore"
  type        = string
  default     = "us-central1"
}

variable "service_name" {
  description = "Cloud Run service name"
  type        = string
  default     = "saas-hub-backend"
}

variable "container_image" {
  description = "Container image URI in Artifact Registry or GCR for the backend proxy"
  type        = string
}

variable "n8n_webhook_url" {
  description = "Production n8n webhook URL stored in Secret Manager"
  type        = string
  sensitive   = true
}

variable "alert_email" {
  description = "Email address for Cloud Monitoring alert notifications"
  type        = string
}
