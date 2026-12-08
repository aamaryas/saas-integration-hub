# SaaS Integration Hub

**Enterprise Workflow & Scheduling Cloud** — A production-grade, multi-SaaS automation platform that unifies scheduling requests, conflict-safe calendar booking, read-only document generation, audit logging, and email orchestration across **AWS Serverless**, **Vercel**, and **n8n Cloud**.

Engineered by **Amar Yasser**, **Abdallah Mohamed**, **Abdelrahman Ahmed**, and **Yassin Salah**.  
**Live Production Portal:** https://saas-hub-cloud.vercel.app

---

## Executive Overview

Modern operations teams rely on disconnected SaaS tools—calendars, cloud drives, and email—for client onboarding and meeting coordination. Manual handoffs lead to double-bookings, inconsistent documentation, and missing audit trails.

**SaaS Integration Hub** eliminates manual coordination through three decoupled layers:
1. **Web Portal (`frontend/`)**: Responsive edge-hosted web application with session authentication, double-submit protection, live API health telemetry, and real-time execution logs.
2. **Serverless Backend Proxy (`backend/`)**: AWS Lambda + HTTP API Gateway service that validates payloads, archives raw JSON records to **Amazon S3** (SSE-S3 encrypted), persists execution telemetry in **Amazon DynamoDB**, and retrieves orchestration endpoints from **AWS Secrets Manager**.
3. **Workflow Orchestration (`n8n-workflows/`)**: Event-driven pipeline that checks for overlapping calendar events (`409 Conflict` on overlap), creates a **Google Calendar** event with `.ics` attendee invites, generates and shares a read-only **Google Drive** `.md` summary, sends a **Gmail** confirmation with a 1-click "Add to Google Calendar" link, and routes runtime failures to a dedicated **Error Handler**.

For deep architectural analysis and concurrency benchmark results, see [docs/ARCHITECTURE_REPORT.md](docs/ARCHITECTURE_REPORT.md).

---

## System Architecture

```mermaid
flowchart LR
  User["Client Browser"] -->|"HTTPS (Vercel Edge)"| FE["Web Portal\n(HTML/CSS/JS + Auth)"]
  FE -->|"POST /api/trigger"| APIGW["HTTP API Gateway\n+ Lambda Proxy (Node.js 20)"]
  APIGW -->|"Read Secret"| SM["AWS Secrets Manager"]
  APIGW -->|"Persist Telemetry"| DDB["Amazon DynamoDB\n(PAY_PER_REQUEST)"]
  APIGW -->|"Archive Payload"| S3["Amazon S3\n(Private + SSE-S3)"]
  APIGW -->|"POST Webhook"| N8N["n8n Cloud Engine\n(<N8N_WEBHOOK_ENDPOINT>)"]
  N8N -->|"1. Check Conflicts (getAll)"| GCAL_CHK["Google Calendar"]
  GCAL_CHK -->|"2. Create Event (sendUpdates=all)"| GCAL["Google Calendar"]
  GCAL -->|"3. Create & Share Read-Only .md"| GDRV["Google Drive"]
  GDRV -->|"4. Send HTML + 1-Click Link"| GML["Gmail"]
  N8N -.->|"On Failure"| ERR["Error Trigger -> Gmail Alert"]
  APIGW -->|"Metrics & 5xx Alarms"| CW["Amazon CloudWatch"]
```

---

## Repository Structure

```text
saas-integration-hub/
├── .env.example                        # Local Docker Compose environment template
├── .gitignore                          # Excludes .env, tfvars, tfstate, node_modules, .vercel, .firebase
├── docker-compose.yml                  # Local n8n + PostgreSQL 15 development stack
├── backend/
│   ├── Dockerfile                      # Container runtime option
│   ├── .env.example                    # Backend environment variables template
│   ├── package.json                    # Express + AWS SDK v3 + serverless-http dependencies
│   ├── server.js                       # Serverless proxy (DynamoDB, S3, Secrets Manager, n8n)
│   ├── lambda.js                       # AWS Lambda handler entrypoint
│   └── test.js                         # Automated unit & integration tests (node --test)
├── docs/
│   └── ARCHITECTURE_REPORT.md          # Enterprise Architecture & Engineering Whitepaper
├── frontend/
│   ├── index.html                      # Auth screen, Request Form, Results & Live Execution Logs
│   ├── style.css                       # Responsive UI styles & loading spinner
│   ├── firebase-config.js              # Runtime API endpoint & optional Firebase Auth config
│   ├── firebase.json                   # Optional Firebase Hosting configuration
│   └── app.js                          # Auth abstraction, double-submit guard & API client
├── n8n-workflows/
│   ├── saas-hub-workflow.json          # Conflict Check -> Calendar -> Drive -> Share -> Gmail -> Respond
│   └── error-handler-workflow.json     # Error Trigger -> Gmail Alert
├── terraform/
│   ├── main.tf                         # S3, DynamoDB, Secrets Manager, IAM, Lambda, API Gateway, CloudWatch
│   ├── variables.tf                    # Input variables
│   ├── outputs.tf                      # Provisioned resource outputs
│   └── terraform.tfvars.example        # Example variable values
└── load-test/
    └── load-test.js                    # Zero-dependency concurrent load generator
```

---

## Security & Access Control Design

- **OAuth2 & Vault Secrets**: Google Workspace integrations authenticate via OAuth2 inside n8n Cloud, while the orchestration webhook URL is stored in **AWS Secrets Manager** and injected at runtime—never hardcoded in application code.
- **Least-Privilege IAM**: The Lambda execution role is scoped strictly to CloudWatch Logs, `s3:PutObject` (`payloads/*`), `dynamodb:PutItem|Scan|GetItem`, and `secretsmanager:GetSecretValue` on the single webhook secret.
- **Read-Only Document Isolation**: Generated Google Drive confirmation files are shared with `type: "anyone"`, `role: "reader"`, and `allowFileDiscovery: false` so recipients can view/download immediately without edit access or access-request prompts.
- **Duplicate Booking Prevention**: The portal enforces an in-flight submit lock with a loading spinner, while the orchestration layer queries Google Calendar (`getAll`) for overlapping events and returns `409 Conflict` when a slot is occupied.

---

## Local Development

```bash
# 1. Start local n8n + PostgreSQL (optional for workflow authoring)
cp .env.example .env
docker compose up -d

# 2. Run backend proxy and unit tests
cd backend
cp .env.example .env
npm install
npm test
npm start

# 3. Serve frontend locally
npx serve frontend -l 8085
```

---

## Cloud Deployment

### 1. Provision AWS Infrastructure (Terraform)
```bash
cd terraform
cp terraform.tfvars.example terraform.tfvars
# Set aws_profile, n8n_webhook_url, and alert_email in terraform.tfvars (git-ignored)
terraform init
terraform plan
terraform apply
```

### 2. Deploy Frontend (Vercel)
Configure `backendBaseUrl` in `frontend/firebase-config.js`, then:
```bash
cd frontend
npx vercel --prod --yes
```

---

## Load Testing & Observability

```bash
cd load-test
node load-test.js --url <AWS_API_GATEWAY_ENDPOINT>/healthz --method GET --concurrency 25 --requests 500
node load-test.js --url <AWS_API_GATEWAY_ENDPOINT>/api/trigger --method POST --concurrency 15 --requests 150
```

---

## Engineering Team

- **Amar Yasser** ([@aamaryas](https://github.com/aamaryas))
- **Abdallah Mohamed** ([@Abdallahabohegazy](https://github.com/Abdallahabohegazy))
- **Abdelrahman Ahmed** ([@abodakhairat5](https://github.com/abodakhairat5))
- **Yassin Salah**
