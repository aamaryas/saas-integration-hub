/**
 * Runtime configuration for SaaS Integration Hub Frontend.
 * Update `backendBaseUrl` after `terraform apply` / `gcloud run deploy`,
 * and populate `firebase` to enable Firebase Authentication in production.
 */
window.HUB_CONFIG = {
  backendBaseUrl: "https://vcst1m8we5.execute-api.us-east-1.amazonaws.com",
  n8nCloudWebhookUrl: "https://your-instance.app.n8n.cloud/webhook/saas-hub-trigger",
  n8nLocalTestUrl: "http://localhost:5678/webhook-test/saas-hub-trigger",
  firebase: null,
  /*
  firebase: {
    apiKey: "YOUR_FIREBASE_API_KEY",
    authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
    projectId: "YOUR_PROJECT_ID",
    appId: "YOUR_FIREBASE_APP_ID"
  }
  */
};
