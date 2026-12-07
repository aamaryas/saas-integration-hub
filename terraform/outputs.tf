output "cloud_run_url" {
  description = "Public HTTPS URL of the Cloud Run backend proxy"
  value       = google_cloud_run_v2_service.backend.uri
}

output "gcs_bucket_name" {
  description = "GCS bucket storing archived JSON payloads"
  value       = google_storage_bucket.payload_archive.name
}

output "firestore_database" {
  description = "Firestore database name"
  value       = google_firestore_database.default.name
}

output "secret_id" {
  description = "Secret Manager secret ID holding the n8n webhook URL"
  value       = google_secret_manager_secret.n8n_webhook_url.secret_id
}

output "service_account_email" {
  description = "Least-privilege Service Account email attached to Cloud Run"
  value       = google_service_account.cloud_run_sa.email
}

output "monitoring_dashboard_id" {
  description = "Cloud Monitoring Dashboard resource ID"
  value       = google_monitoring_dashboard.saas_hub_dashboard.id
}
