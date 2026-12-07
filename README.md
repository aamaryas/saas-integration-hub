# SaaS Integration Hub

**SET 472 Cloud Computing Project** — A cloud-native workflow orchestration portal that unifies user booking requests, conflict-safe scheduling, document generation, and automated email notifications across **Google Cloud Platform**, **Vercel / Firebase Hosting**, and **n8n Cloud**.

---

## Project Overview & Problem Statement

Organizations frequently rely on disconnected SaaS tools (calendars, cloud drives, and email) for onboarding and meeting coordination. Manual coordination causes double-bookings, inconsistent documentation, and missing audit trails.

**SaaS Integration Hub** solves this by providing:
1. A responsive **Web Portal** with authentication, double-submit protection, and real-time execution logs.
2. A serverless **Cloud Run Backend Proxy** that validates requests, archives raw JSON payloads to **Google Cloud Storage**, logs execution telemetry to **Cloud Firestore**, and retrieves webhook secrets from **Secret Manager**.
3. An **n8n Cloud Orchestration Workflow** that checks for calendar conflicts (`409 Conflict` if booked), creates a **Google Calendar** event with `.ics` attendee invites, generates and shares a read-only **Google Drive** `.md` summary document, dispatches a **Gmail** confirmation with a 1-click "Add to Google Calendar" link, and routes failures to a dedicated **Error Handler** workflow.

---

## System Architecture

```mermaid
flowchart LR
  User["Browser User"] -->|"HTTPS (Vercel / Firebase Hosting)"| FE["Frontend Portal\n(HTML/CSS/JS + Firebase Auth)"]
  FE -->|"POST /api/trigger"| CR["Cloud Run Backend Proxy\n(Node.js / Express, min=1 max=5)"]
  CR -->|"Read Webhook Secret"| SM["Google Secret Manager"]
  CR -->|"Log Execution Record"| FS["Cloud Firestore"]
  CR -->|"Archive JSON Payload"| GCS["Google Cloud Storage"]
  CR -->|"POST Webhook"| N8N["n8n Cloud Orchestration\n(/webhook/saas-hub-trigger)"]
  N8N -->|"1. Check Conflicts (getAll)"| GCAL_CHK["Google Calendar"]
  GCAL_CHK -->|"2. Create Event (sendUpdates=all)"| GCAL["Google Calendar"]
  GCAL -->|"3. Create & Share Read-Only .md"| GDRV["Google Drive"]
  GDRV -->|"4. Send HTML + 1-Click Link"| GML["Gmail"]
  N8N -.->|"On Failure"| ERR["Error Trigger -> Gmail Alert"]
  CR -->|"Telemetry & 5xx Alerts"| MON["Cloud Monitoring Dashboard"]
```

---

## Repository Structure

```text
saas-integration-hub/
├── .env.example                        # Local Docker Compose environment template
├── .gitignore                          # Excludes .env, tfvars, tfstate, node_modules, .vercel, .firebase
├── docker-compose.yml                  # Local n8n + PostgreSQL 15 development stack
├── backend/
│   ├── Dockerfile                      # Production container for Google Cloud Run
│   ├── .env.example                    # Backend environment variables template
│   ├── package.json                    # Express + GCP SDK dependencies
│   ├── server.js                       # Cloud Run proxy (Firestore, GCS, Secret Manager, n8n)
│   └── test.js                         # Automated unit & integration tests (node --test)
├── frontend/
│   ├── index.html                      # Auth screen, Request Form, Created Resources & Execution Logs
│   ├── style.css                       # Responsive UI styles & loading spinner
│   ├── firebase-config.js              # Runtime endpoints & Firebase Auth configuration
│   ├── firebase.json                   # Firebase Hosting configuration
│   └── app.js                          # Auth provider abstraction, double-submit guard & webhook client
├── n8n-workflows/
│   ├── saas-hub-workflow.json          # Conflict Check -> Calendar -> Drive -> Share -> Gmail -> Respond
│   └── error-handler-workflow.json     # Error Trigger -> Gmail Alert
├── terraform/
│   ├── main.tf                         # Cloud Run, GCS, Firestore, Secret Manager, IAM, Monitoring
│   ├── variables.tf                    # Input variables
│   ├── outputs.tf                      # Provisioned resource outputs
│   └── terraform.tfvars.example        # Example variable values
└── load-test/
    └── load-test.js                    # Zero-dependency concurrent load generator
```

---

## Security & Access Control Design

- **OAuth2 & Secret Manager**: Google Workspace integrations use OAuth2 credentials managed inside n8n Cloud, while the production n8n webhook URL is stored in **Google Secret Manager** (`N8N_WEBHOOK_URL`) and never hardcoded in backend source code.
- **Least-Privilege IAM**: The Cloud Run service runs under a dedicated Service Account (`saas-hub-run-sa`) granted only `roles/datastore.user`, `roles/logging.logWriter`, bucket-scoped `roles/storage.objectCreator`, and secret-scoped `roles/secretmanager.secretAccessor`.
- **Read-Only File Isolation**: Generated Google Drive confirmation `.md` files are shared with `type: "anyone"` and `role: "reader"` (`allowFileDiscovery: false`) so recipients can view/download without editing or triggering access-request prompts.
- **Duplicate Booking Prevention**: The frontend enforces an `isSubmitting` in-flight guard and disables the Submit button with a spinner, while n8n queries `Google Calendar (getAll)` for overlapping events and returns HTTP `409 Conflict` if the slot is already taken.

---

## Local Setup

### 1. Local n8n + PostgreSQL (Docker Compose)
```bash
cp .env.example .env
# Edit .env with strong local credentials
docker compose up -d
# n8n UI available at http://localhost:5678
```

### 2. Backend Proxy (Local Mode)
```bash
cd backend
cp .env.example .env
npm install
npm test
npm start
# Listening on http://localhost:8080
```

### 3. Frontend Portal
```bash
npx serve frontend -l 8085
# Open http://localhost:8085
```

---

## Cloud Deployment

### 1. Import & Activate n8n Cloud Workflows
1. Import `n8n-workflows/error-handler-workflow.json` and `n8n-workflows/saas-hub-workflow.json` into your n8n Cloud instance.
2. Attach your Google Calendar, Google Drive, and Gmail OAuth2 credentials and set the alert recipient in the Error Handler workflow.
3. Publish/activate the main workflow to expose `https://your-instance.app.n8n.cloud/webhook/saas-hub-trigger`.

### 2. Provision GCP Infrastructure with Terraform
```bash
# Build and push the backend container image
gcloud auth configure-docker us-central1-docker.pkg.dev
gcloud artifacts repositories create saas-hub --repository-format=docker --location=us-central1
cd backend
gcloud builds submit --tag us-central1-docker.pkg.dev/YOUR_PROJECT_ID/saas-hub/backend:latest .

# Provision Cloud Run (min=1, max=5), Firestore, GCS, Secret Manager & Monitoring
cd ../terraform
cp terraform.tfvars.example terraform.tfvars
# Populate terraform.tfvars (git-ignored)
terraform init
terraform plan
terraform apply
```

### 3. Deploy Frontend (Vercel or Firebase Hosting)
Update `frontend/firebase-config.js` with your Cloud Run URL (`backendBaseUrl`), n8n webhook URL (`n8nCloudWebhookUrl`), and optional Firebase Auth keys:

- **Vercel:**
  ```bash
  cd frontend
  npx vercel --prod --yes
  ```
- **Firebase Hosting:**
  ```bash
  cd frontend
  firebase login
  firebase deploy --only hosting
  ```

---

## Load Testing & Cloud Monitoring Verification

Run concurrent requests against your Cloud Run service and observe the **Active Container Instance Count**, **Request Count**, and **p95 Latency** tiles in the Terraform-provisioned Cloud Monitoring Dashboard:

```bash
cd load-test
node load-test.js --url https://YOUR_CLOUD_RUN_URL/healthz --method GET --concurrency 25 --requests 500
```

To load-test the full `/api/trigger` proxy path:
```bash
node load-test.js --url https://YOUR_CLOUD_RUN_URL/api/trigger --method POST --concurrency 10 --requests 50
```
