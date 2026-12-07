# SaaS Integration Hub

**A cloud-native workflow** — orchestration portal that unifies user booking requests, conflict-safe scheduling, document generation, and automated email notifications across **Amazon Web Services (AWS)**, **Vercel**, and **n8n Cloud**.

---

## Project Overview & Problem Statement

Organizations frequently rely on disconnected SaaS tools (calendars, cloud drives, and email) for onboarding and meeting coordination. Manual coordination causes double-bookings, inconsistent documentation, and missing audit trails.

**SaaS Integration Hub** solves this by providing:
1. A responsive **Web Portal** (hosted on **Vercel**) with authentication, double-submit protection, and real-time execution logs.
2. A serverless **AWS Lambda + HTTP API Gateway** backend proxy (`us-east-1`) that validates requests, archives raw JSON payloads to **Amazon S3**, logs execution metadata to **Amazon DynamoDB** (`saas-hub-executions`), and fetches the webhook URL from **AWS Secrets Manager**.
3. An **n8n Cloud Orchestration Workflow** that checks for calendar conflicts (`409 Conflict` if booked), creates a **Google Calendar** event with `.ics` attendee invites, generates and shares a read-only **Google Drive** `.md` summary document, dispatches a **Gmail** confirmation with a 1-click "Add to Google Calendar" link, and routes failures to a dedicated **Error Handler** workflow.

---

## System Architecture

```mermaid
flowchart LR
  User["Browser User"] -->|"HTTPS (Vercel)"| FE["Frontend Portal\n(HTML/CSS/JS + Auth)"]
  FE -->|"POST /api/trigger"| APIGW["AWS HTTP API Gateway\n+ Lambda Proxy (Node.js 20)"]
  APIGW -->|"Read Webhook Secret"| SM["AWS Secrets Manager"]
  APIGW -->|"Log Execution Record"| DDB["Amazon DynamoDB\n(saas-hub-executions)"]
  APIGW -->|"Archive JSON Payload"| S3["Amazon S3\n(Private + SSE-S3)"]
  APIGW -->|"POST Webhook"| N8N["n8n Cloud Orchestration\n(/webhook/saas-hub-trigger)"]
  N8N -->|"1. Check Conflicts (getAll)"| GCAL_CHK["Google Calendar"]
  GCAL_CHK -->|"2. Create Event (sendUpdates=all)"| GCAL["Google Calendar"]
  GCAL -->|"3. Create & Share Read-Only .md"| GDRV["Google Drive"]
  GDRV -->|"4. Send HTML + 1-Click Link"| GML["Gmail"]
  N8N -.->|"On Failure"| ERR["Error Trigger -> Gmail Alert"]
  APIGW -->|"Telemetry & 5xx Alarms"| CW["Amazon CloudWatch Dashboard"]
```

---

## Repository Structure

```text
saas-integration-hub/
├── .env.example                        # Local Docker Compose environment template
├── .gitignore                          # Excludes .env, tfvars, tfstate, node_modules, .vercel, .firebase
├── docker-compose.yml                  # Local n8n + PostgreSQL 15 development stack
├── backend/
│   ├── Dockerfile                      # Container build option
│   ├── .env.example                    # Backend environment variables template
│   ├── package.json                    # Express + AWS SDK v3 + serverless-http dependencies
│   ├── server.js                       # Backend proxy (DynamoDB, S3, Secrets Manager, n8n)
│   ├── lambda.js                       # AWS Lambda handler wrapper
│   └── test.js                         # Automated unit & integration tests (node --test)
├── frontend/
│   ├── index.html                      # Auth screen, Request Form, Created Resources & Execution Logs
│   ├── style.css                       # Responsive UI styles & loading spinner
│   ├── firebase-config.js              # Runtime endpoints & optional Firebase Auth configuration
│   ├── firebase.json                   # Optional Firebase Hosting configuration
│   └── app.js                          # Auth provider abstraction, double-submit guard & webhook client
├── n8n-workflows/
│   ├── saas-hub-workflow.json          # Conflict Check -> Calendar -> Drive -> Share -> Gmail -> Respond
│   └── error-handler-workflow.json     # Error Trigger -> Gmail Alert
├── terraform/
│   ├── main.tf                         # S3, DynamoDB, Secrets Manager, IAM, Lambda, API Gateway, CloudWatch
│   ├── variables.tf                    # Input variables (aws_profile = "uni-hub")
│   ├── outputs.tf                      # Provisioned resource outputs
│   └── terraform.tfvars.example        # Example variable values
└── load-test/
    └── load-test.js                    # Zero-dependency concurrent load generator
```

---

## Security & Access Control Design

- **OAuth2 & AWS Secrets Manager**: Google Workspace integrations use OAuth2 credentials managed inside n8n Cloud, while the production n8n webhook URL is stored in **AWS Secrets Manager** (`saas-hub/n8n-webhook-url`) and never hardcoded in backend source code.
- **Least-Privilege IAM**: The Lambda execution role (`saas-hub-lambda-role`) is granted only scoped CloudWatch Logs, `s3:PutObject` (`payloads/*`), `dynamodb:PutItem|Scan|GetItem`, and `secretsmanager:GetSecretValue`.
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

## AWS Cloud Deployment (`--profile uni-hub`, `us-east-1`)

### 1. Provision AWS Infrastructure with Terraform
```bash
cd terraform
cp terraform.tfvars.example terraform.tfvars
# Populate terraform.tfvars (git-ignored)
terraform init
terraform plan
terraform apply
```

### 2. Deploy Frontend to Vercel
Update `frontend/firebase-config.js` with your API Gateway URL (`backendBaseUrl`), then:
```bash
cd frontend
npx vercel --prod --yes
```

---

## Load Testing & CloudWatch Verification

Run concurrent requests against the AWS API Gateway endpoint and observe **API Gateway Count / 5xx** and **Lambda Invocations / ConcurrentExecutions / p95 Duration** in the `saas-hub-telemetry` CloudWatch Dashboard:

```bash
cd load-test
node load-test.js --url https://YOUR_API_GATEWAY_URL/healthz --method GET --concurrency 25 --requests 500
```

To load-test the full `/api/trigger` proxy path:
```bash
node load-test.js --url https://YOUR_API_GATEWAY_URL/api/trigger --method POST --concurrency 10 --requests 50
```

---

## Team & Contributors

- **Amar Yasser** ([@aamaryas](https://github.com/aamaryas))
- **Abdallah Mohamed** ([@Abdallahabohegazy](https://github.com/Abdallahabohegazy))
- **Abdelrahman Ahmed** ([@abodakhairat5](https://github.com/abodakhairat5))
