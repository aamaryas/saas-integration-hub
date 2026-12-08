# SaaS Integration Hub — Automated Multi-Cloud Workflow & Scheduling Platform

**Technical Architecture, Implementation, Security, Scalability & Cost Engineering Report**

---

## 1. Cover Page

| Field | Detail |
|---|---|
| **Project Title** | **SaaS Integration Hub — Automated Multi-Cloud Workflow & Scheduling Platform** |
| **Document Type** | Enterprise Cloud Architecture, Implementation & Verification Report |
| **Live Production URL** | https://saas-hub-cloud.vercel.app |
| **GitHub Repository** | https://github.com/aamaryas/saas-integration-hub |
| **Primary Cloud Region** | AWS `us-east-1` (N. Virginia) + Vercel Global Edge CDN + n8n Cloud |
| **Version** | 1.0 (Production Release) |

### Engineering Team (4 Members)

| Team Member | Engineering Role | Core Responsibilities |
|---|---|---|
| **Amar Yasser** | Cloud Architecture, Terraform IaC & Security Lead | Multi-cloud topology, `terraform/` IaC stack, IAM least-privilege policies, Secrets Manager, Git security hygiene |
| **Abdallah Mohamed** | Frontend Portal, Authentication & CDN Lead | Monochrome Swiss SaaS UI, 3-pane Cal.com-style scheduler, Guest Mode (`?book=<handle>`), Vercel Edge CDN |
| **Abdelrahman Ahmed** | n8n Orchestration & Google Workspace APIs Lead | n8n Cloud workflows, Calendar conflict engine (`409`), Google Drive read-only sharing, Gmail & Error Handler |
| **Yassin Salah** | Serverless Backend, Storage, Load Testing, Monitoring & Cost Lead | Express/Lambda proxy, DynamoDB & S3 persistence, 150-request concurrency benchmark, CloudWatch & Cost Model |

---

## 2. Problem Statement & Target Users

### 2.1 Operational Problem: SaaS Fragmentation & Scheduling Friction
Modern engineering, consulting, and operations teams coordinate client interactions across multiple disconnected Software-as-a-Service (SaaS) applications. A typical meeting booking lifecycle requires switching between at least three separate tools:
1. **Calendar Management (Google Calendar):** Checking availability manually, creating an event, adding attendees, and ensuring timezone alignment.
2. **Documentation & Knowledge Storage (Google Drive):** Creating a structured agenda or confirmation brief, placing it in a drive, configuring permissions so external attendees do not encounter "Request Access" prompts, and copying the document link.
3. **Notification & Auditability (Gmail & Internal Logs):** Sending a confirmation email with both the event link and document link, and recording the interaction in an internal tracking sheet or database for compliance.

Performing these steps manually introduces four concrete failure modes:
- **Double-Booking & Race Conditions:** Without automated pre-booking availability checks and client-side submission locks, simultaneous requests or accidental double-clicks overwrite or overlap scheduled slots.
- **Permission Misconfiguration:** Files shared hastily either expose edit/delete rights to external recipients or remain private, blocking attendees behind Google Drive access walls when signed into secondary accounts.
- **Zero Centralized Audit Trail:** When scheduling relies on ad-hoc client-side clicks or unlogged webhooks, teams lose visibility into failed requests, conflict rates, latency spikes, and raw payload history.
- **Credential Sprawl:** Embedding API keys or webhook URLs directly inside frontend JavaScript or repository files exposes critical automation endpoints to abuse.

### 2.2 Solution Summary
**SaaS Integration Hub** eliminates manual coordination by unifying a distraction-free web portal, a serverless AWS backend proxy, and an automated n8n Cloud workflow engine behind a single atomic HTTP transaction. Every booking request is validated at the edge, archived to encrypted object storage, logged to a NoSQL audit table, checked for calendar conflicts, executed across Google Calendar, Google Drive, and Gmail, and returned to the user with immediate confirmation links and `.ics` export.

### 2.3 Target Users & Personas
- **Internal Hosts & Operations Teams (Authenticated Workspace):** Team leads, solutions architects, and project coordinators who manage recurring meetings (`15m Quick Sync`, `30m Product Demo`, `60m Strategy`), monitor their user-scoped booking history, export CSV audit reports, download `.ics` files, and share a personal public booking URL (`?book=<handle>`).
- **External Clients & Stakeholders (Public Guest Mode):** External partners or clients who open a shared `?book=<handle>` link without creating an account, view real-time open time slots in their automatically detected browser timezone, submit a booking, and receive an instant `.ics` calendar invite plus a read-only summary document.
- **Platform & Cloud Administrators:** DevOps and security engineers who provision the entire stack reproducibly via Terraform, monitor request latency and `5xx` error rates in Amazon CloudWatch, and receive automated alerts via Amazon SNS and n8n Error Handler workflows.

---

## 3. System Architecture Diagram & Network Flow

### 3.1 Three-Tier Serverless Multi-Cloud Architecture

```mermaid
flowchart TB
  subgraph Edge["Tier 1: Edge Presentation Layer (Vercel)"]
    Browser["Client Browser\n(Authenticated Workspace & Guest ?book=<handle>)"]
    Vercel["Vercel Global Edge CDN\n(frontend/index.html, style.css, app.js)"]
  end

  subgraph AWS["Tier 2: Serverless Backend & Persistence Layer (AWS us-east-1)"]
    APIGW["AWS HTTP API Gateway v2\n(TLS 1.2+ & CORS)"]
    Lambda["AWS Lambda (Node.js 20.x)\nExpress + serverless-http Proxy"]
    SM["AWS Secrets Manager\n(saas-hub/n8n-webhook-url)"]
    DDB["Amazon DynamoDB\n(saas-hub-executions · PAY_PER_REQUEST)"]
    S3["Amazon S3 Bucket\n(Private · SSE-S3 AES-256 Archive)"]
    CW["Amazon CloudWatch\n(Dashboard & 5xx Metric Alarm)"]
    SNS["Amazon SNS Topic\n(Email Alert Subscription)"]
  end

  subgraph SaaS["Tier 3: SaaS Orchestration Layer (n8n Cloud & Google Workspace)"]
    WH["n8n Webhook Trigger\n(POST <N8N_WEBHOOK_ENDPOINT>)"]
    CHK["Google Calendar (getAll)\nConflict Detection"]
    IF{"Slot Occupied?"}
    RES409["Respond HTTP 409\n(Conflict JSON)"]
    GCAL["Google Calendar (create)\nAttendee Invite (sendUpdates=all)"]
    GDRV["Google Drive (createFromText)\nConfirmation - Name.md"]
    SHARE["Google Drive (share)\nanyone / reader (Read-Only)"]
    GML["Gmail (send)\nHTML + 1-Click Calendar Link"]
    RES200["Respond HTTP 200\n{status, calendarLink, fileLink}"]
    ERR["Error Trigger Workflow\nGmail Ops Failure Alert"]
  end

  Browser -->|"HTTPS GET"| Vercel
  Browser -->|"HTTPS POST /api/trigger\nGET /healthz, /api/logs"| APIGW
  APIGW -->|"Proxy Event v2.0"| Lambda
  Lambda -->|"GetSecretValue"| SM
  Lambda -->|"PutItem / Scan"| DDB
  Lambda -->|"PutObject (payloads/)"| S3
  APIGW -->|"Metrics (Count, 5xx)"| CW
  Lambda -->|"Metrics (Invocations, Duration)"| CW
  CW -->|"Threshold > 5 in 5m"| SNS
  Lambda -->|"HTTPS POST JSON"| WH
  WH --> CHK --> IF
  IF -->|"Yes ($json.id present)"| RES409
  IF -->|"No ($json.id empty)"| GCAL --> GDRV --> SHARE --> GML --> RES200
  WH -.->|"Runtime Failure"| ERR
```

### 3.2 Detailed Network & Data Flow
1. **Static Edge Delivery (`HTTPS`):** A user navigates to `https://saas-hub-cloud.vercel.app`. Vercel's global edge network serves `index.html`, `style.css`, `firebase-config.js`, and `app.js` over TLS with `cleanUrls: true`.
2. **Client Initialization & Liveness Check (`GET /healthz`, `GET /api/logs`):**
   - In **Authenticated Mode**, the user signs in (backed by `LocalAuthProvider` or `FirebaseAuthProvider` when configured in `firebase-config.js`), enters the App Shell, and `app.js` issues `GET <AWS_API_GATEWAY_ENDPOINT>/healthz` (measuring round-trip latency for the sidebar `Operational` indicator) and `GET <AWS_API_GATEWAY_ENDPOINT>/api/logs?limit=50` (filtering records client-side to the authenticated user's email).
   - In **Guest Mode (`?book=<handle>`)**, `app.js` bypasses the sign-in screen, renders `"Book a meeting with <Name>"`, and queries `GET /api/logs?limit=50` silently strictly to mark already-confirmed hours as `Booked` on the selected date without exposing any private meeting titles or emails.
3. **Request Submission & Validation (`POST /api/trigger`):** When the user selects a preset (`15m`, `30m`, or `60m`), picks a date and time slot, and clicks **Schedule meeting**, `app.js` sets an `isSubmitting` in-flight guard and disables the button with a spinner. It posts `{ name, email, eventTitle, startTime, endTime, description }` as `application/json` to HTTP API Gateway v2.
4. **API Gateway & Lambda Ingress:** HTTP API Gateway v2 terminates TLS, enforces CORS headers (`AllowOrigins: *`, `AllowMethods: GET, POST, OPTIONS`), and invokes the `saas-hub-backend` Lambda function (`nodejs20.x`, 512 MB RAM, 30s timeout) using `AWS_PROXY` payload format `2.0` (`lambda.js` wrapping Express `server.js` via `serverless-http`).
5. **Parallel Payload Archiving & Secret Resolution:** `server.js` validates all five required fields (`400 Bad Request` if incomplete), generates a UUIDv4 `requestId`, and runs two AWS SDK v3 operations concurrently via `Promise.all`:
   - **Amazon S3 (`PutObjectCommand`):** Writes the formatted JSON payload (`{ requestId, receivedAt, payload }`) to `payloads/<timestamp>-<requestId>.json` in the private, SSE-S3 encrypted archive bucket.
   - **AWS Secrets Manager (`GetSecretValueCommand`):** Retrieves the n8n orchestration endpoint from `saas-hub/n8n-webhook-url` and caches it in memory for warm Lambda invocations.
6. **Initial Audit Persistence & Upstream Orchestration:** Lambda writes a `pending` record into DynamoDB (`saas-hub-executions`) and forwards the JSON payload via HTTPS `POST` to n8n Cloud:
   - **Conflict Check (`Check Existing Events` + `Slot Already Booked?`):** Queries Google Calendar (`getAll`, `timeMin = startTime`, `timeMax = endTime`, `recurringEventHandling: expand`, `alwaysOutputData: true`). If an existing event `id` is returned, n8n responds immediately with `HTTP 409` (`{ status: 'conflict', message: 'This time slot is already booked. Please choose another time.' }`).
   - **Booking Execution:** If the slot is free, n8n creates the Google Calendar event (`sendUpdates: "all"`, `attendees: [email]`), creates `Confirmation - <name>.md` in Google Drive (`createFromText`), shares the file read-only (`type: "anyone"`, `role: "reader"`, `allowFileDiscovery: false`), sends an HTML confirmation email via Gmail containing both `htmlLink` and a URL-encoded 1-click Google Calendar template link (`action=TEMPLATE&text=...&dates=...`), and returns `HTTP 200` with `{ status: 'success', calendarLink, fileLink }`.
7. **Final Audit Update & Client Response:** Lambda updates the DynamoDB item with final status (`success`, `conflict`, or `error`), `durationMs`, `calendarLink`, and `fileLink`, and returns the JSON payload to the browser, where the inline confirmation card offers **Open in Calendar**, **View Summary Doc**, **Download `.ics`**, and **Copy Doc Link**.

---

## 4. Cloud Service Model & Deployment Model (with Justification)

### 4.1 Hybrid Serverless Service Model: FaaS + Managed PaaS + SaaS
Rather than provisioning raw **Infrastructure as a Service (IaaS)** virtual machines (such as Amazon EC2 instances requiring OS patching, Nginx reverse-proxy tuning, PM2 process supervision, and idle compute billing), SaaS Integration Hub intentionally composes three higher-level cloud service models:

| Layer | Service | Cloud Service Model | Why Chosen Over Alternatives (e.g., IaaS / EC2) |
|---|---|---|---|
| **Backend Proxy Compute** | **AWS Lambda (`nodejs20.x`)** | **FaaS** (Function as a Service) | Zero idle cost when no bookings occur; sub-second horizontal burst scaling; zero OS or runtime patching overhead compared to EC2 or self-managed ECS clusters. |
| **API Ingress** | **AWS HTTP API Gateway v2** | **PaaS / Managed Serverless** | Native TLS termination, built-in CORS preflight handling, and ~70% lower per-million-request pricing than REST API v1, eliminating self-managed Nginx/ALB infrastructure. |
| **Database & Archive** | **Amazon DynamoDB & Amazon S3** | **PaaS / Managed Storage** | `PAY_PER_REQUEST` DynamoDB avoids fixed RDS PostgreSQL hourly instance costs; S3 provides 11 nines of durability and native SSE-S3 encryption without EBS volume management. |
| **Edge Web Hosting** | **Vercel Global Edge CDN** | **PaaS / Edge CDN** | Zero-config static delivery across global edge PoPs, immutable deployment URLs for verification, and instant atomic rollbacks. |
| **Workflow & Productivity** | **n8n Cloud & Google Workspace** | **SaaS** (Software as a Service) | Offloads OAuth2 token refresh flows, visual workflow branching, error-trigger alerting, calendar `.ics` dispatch, and document hosting to battle-tested SaaS platforms. |

**Architectural Trade-off Justification:** Express (`backend/server.js`) is decoupled from the Lambda wrapper (`backend/lambda.js`). This means the exact same application logic can run locally with an in-memory store (`USE_AWS_SERVICES=false`) for fast unit testing, inside Docker containers (`backend/Dockerfile`) if container portability is ever needed, or as a serverless AWS Lambda function in production (`USE_AWS_SERVICES=true`).

### 4.2 Public Multi-Cloud Deployment Model
The platform uses a **Public Multi-Cloud Deployment Model** spanning **Vercel** (Edge Presentation), **AWS `us-east-1`** (Serverless Compute, Audit Persistence, Secrets & Telemetry), and **n8n Cloud / Google Cloud Workspace** (SaaS Orchestration):
- **Global Low-Latency Edge:** Static assets (`index.html`, `style.css`, `app.js`) are cached at the Vercel edge closest to end users, keeping initial UI paint fast regardless of geographic location.
- **Centralized Security & Compliance Perimeter:** All backend API traffic converges on AWS `us-east-1`, where Secrets Manager, S3 encryption, DynamoDB audit logs, and CloudWatch alarms are governed under a single IAM boundary and Terraform state.
- **Zero Single-Vendor Lock-In at the Presentation or Workflow Layer:** Separating the frontend CDN from the AWS proxy and the n8n workflow engine allows each tier to scale, update, or migrate independently without rewriting core business logic.

---

## 5. Security, Scaling & Monitoring Design (with Evidence)

### 5.1 Security Architecture

#### A. Authentication & Tenant Data Isolation
- **Workspace Sign-In & Registration:** Access to the management portal (`Schedule` + `Bookings` views) is gated behind an authentication layer (`LocalAuthProvider` for standalone evaluation, with a drop-in `FirebaseAuthProvider` activated automatically via `frontend/firebase-config.js`).
- **User-Scoped Bookings:** On the authenticated `Bookings` view, `app.js` filters `/api/logs` records to the signed-in user's email address so users only inspect their own bookings, statuses, and summary documents.
- **Public Guest Isolation (`?book=<handle>`):** External guests accessing a shared booking URL bypass login to book a meeting, while the sidebar, host email, KPI summary strip, and private bookings table remain completely hidden from the DOM.

#### B. Encryption in Transit & at Rest
- **In Transit:** All client-to-Vercel, client-to-API-Gateway, Lambda-to-AWS-services, and Lambda-to-n8n connections enforce HTTPS/TLS 1.2+.
- **At Rest (Amazon S3):** Configured in `terraform/main.tf` with `aws_s3_bucket_server_side_encryption_configuration` (`SSEAlgorithm = "AES256"`) and `aws_s3_bucket_public_access_block` blocking all public ACLs and bucket policies (`block_public_acls = true`, `block_public_policy = true`, `ignore_public_acls = true`, `restrict_public_buckets = true`).
- **At Rest (Amazon DynamoDB & Secrets Manager):** DynamoDB encrypts all table items at rest using AWS-owned KMS keys by default; Secrets Manager encrypts the stored n8n webhook URL using AWS KMS.

#### C. Least-Privilege IAM & Secret Management
The Lambda function assumes `saas-hub-lambda-role`, governed by the inline policy `saas-hub-least-privilege` defined in `terraform/main.tf`:
1. `logs:CreateLogGroup`, `logs:CreateLogStream`, `logs:PutLogEvents` — scoped strictly to `/aws/lambda/saas-hub-backend:*`.
2. `s3:PutObject` — scoped strictly to `arn:aws:s3:::<archive-bucket>/payloads/*` (no `DeleteObject`, `ListBucket`, or `GetObject` permissions).
3. `dynamodb:PutItem`, `dynamodb:Scan`, `dynamodb:GetItem` — scoped strictly to the `saas-hub-executions` table ARN (no `DeleteTable` or `DeleteItem` permissions).
4. `secretsmanager:GetSecretValue` — scoped strictly to the `saas-hub/n8n-webhook-url` secret ARN.

No AWS access keys, secret keys, account IDs, or webhook URLs are stored in source code or Git history. Automated pre-commit scans verify `0` leaked credentials before every push.

#### D. Document Permission Isolation & Conflict Safety
- **Read-Only Drive Links:** The `Share Drive File` node (`n8n-nodes-base.googleDrive`, operation `share`) sets `type: "anyone"`, `role: "reader"`, and `allowFileDiscovery: false`. External recipients can open and download their confirmation `.md` file immediately without encountering a Google Drive "Request Access" wall or being able to alter the record.
- **Double-Booking Prevention:** The client enforces an `isSubmitting` mutex and disables the Submit button during flight, while n8n queries Google Calendar (`getAll`) and aborts with `HTTP 409 Conflict` if an overlapping event exists.

> **[INSERT SCREENSHOT: Live Application — Authenticated 3-Pane Schedule View (Light & Dark Mode) and Guest Booking Mode (`?book=amar`)]**

> **[INSERT SCREENSHOT: AWS IAM Role (`saas-hub-lambda-role`) Least-Privilege Policy & AWS Secrets Manager (`saas-hub/n8n-webhook-url`)]**

> **[INSERT SCREENSHOT: n8n Cloud Orchestration Workflow (`Webhook` -> `Check Existing Events` -> `IF` -> `409` / `Calendar` -> `Drive` -> `Share` -> `Gmail`) & Error Handler]**

---

### 5.2 Scalability & Concurrency Load-Test Evidence

#### A. Serverless Auto-Scaling Architecture
Both AWS HTTP API Gateway v2 and AWS Lambda scale horizontally per incoming request without pre-warmed virtual machines, while DynamoDB (`PAY_PER_REQUEST`) and S3 scale throughput automatically with demand.

#### B. Verified Live Concurrency Benchmark (`load-test/load-test.js`)
To validate real-world throughput, conflict-prevention integrity, and throttling boundaries under concurrent load, we executed our zero-dependency Node.js load generator (`load-test/load-test.js`) against the live AWS API Gateway endpoint:

```bash
node load-test/load-test.js --url <AWS_API_GATEWAY_ENDPOINT>/api/trigger --method POST --concurrency 15 --requests 150
```

| Benchmark Metric | Observed Measurement | Engineering Interpretation |
|---|---|---|
| **Total Requests** | `150` | Contended burst across `15` concurrent workers |
| **Total Duration** | `7.90 s` | Full burst completion window |
| **Sustained Throughput** | `18.99 req/s` | End-to-end API Gateway + Lambda + n8n throughput |
| **Network Errors** | `0` | Zero dropped TCP/TLS connections |
| **HTTP `200 OK` (Confirmed)** | `1` | Exactly one booking claimed the contested slot |
| **HTTP `409 Conflict` (Blocked)** | `30` | Deterministically rejected overlapping bookings |
| **HTTP `503 Service Unavailable`** | `119` | Burst throttling at AWS Lambda default account concurrency (`10`) |
| **Latency `min`** | `150.5 ms` | Fast-fail burst throttling / warm response floor |
| **Latency `p50` (Median)** | `174.0 ms` | Typical warm Lambda / gateway response time |
| **Latency `p95`** | `3,310.6 ms` | End-to-end upstream Google Calendar + Drive + Gmail execution |
| **Latency `p99`** | `4,435.9 ms` | Cold-start + multi-API Google Workspace tail latency |
| **Latency `max`** | `7,365.4 ms` | Peak multi-API orchestration tail |
| **DynamoDB Records Persisted** | `31` | 100% parity (`1` success + `30` conflicts logged) |
| **S3 Payloads Archived** | `31` | 100% parity (`31` JSON objects stored in `payloads/`) |

#### C. Key Benchmark Takeaways
1. **Strict Zero-Double-Booking Guarantee:** Out of 31 requests that reached the backend Lambda and n8n pipeline for the exact same time window, **exactly 1** created a calendar event (`200 OK`) and **30** were safely blocked (`409 Conflict`).
2. **100% Audit Parity:** Every executed Lambda invocation (`31` total) wrote both an S3 archive object (`31`) and a DynamoDB log item (`31`).
3. **Why `503` Occurred & Scaling Path:** Newly provisioned AWS accounts enforce a default unreserved Lambda concurrency limit (`10` concurrent executions). When 15 workers fired 150 requests in 7.90 seconds, excess concurrent requests were shed cleanly at the gateway boundary (`503`) rather than crashing downstream SaaS APIs. In high-volume production, requesting a Lambda concurrency quota increase, buffering bursts with **Amazon SQS**, and adding a DynamoDB conditional write lock (`attribute_not_exists(slotKey)`) eliminates `503` rejections.

> **[INSERT SCREENSHOT: Load Test Terminal Output (`150` requests, `15` concurrency, `18.99 req/s`) & CloudWatch Concurrency / Invocation Graph]**

> **[INSERT SCREENSHOT: Amazon DynamoDB (`saas-hub-executions`) Items & Amazon S3 (`payloads/`) Encrypted Archive Objects]**

---

### 5.3 Monitoring, Telemetry & Alerting
1. **Amazon CloudWatch Dashboard (`saas-hub-telemetry`):** Provisioned via Terraform `aws_cloudwatch_dashboard.main` with two live metric widgets:
   - *API Gateway Requests & 5xx Errors* (`AWS/ApiGateway`: `Count` and `5xx`).
   - *Lambda Invocations, Concurrent Executions & Duration* (`AWS/Lambda`: `Invocations`, `ConcurrentExecutions`, and `p95 Duration`).
2. **Working CloudWatch 5xx Metric Alarm + SNS Email Notification:**
   - `aws_cloudwatch_metric_alarm.api_5xx_alarm` (`saas-hub-5xx-errors`) evaluates `AWS/ApiGateway` `5xx` sum over a `300s` window (`threshold > 5`).
   - Wired via `alarm_actions = [aws_sns_topic.alerts.arn]` to `aws_sns_topic.alerts` (`saas-hub-alerts`) and `aws_sns_topic_subscription.email` (`protocol = "email"`, `endpoint = var.alert_email`).
3. **Frontend Live Telemetry:** The sidebar status indicator calls `GET /healthz` and displays `"Operational"` with live round-trip latency in milliseconds (`JetBrains Mono`, `tabular-nums`).
4. **n8n Workflow Failure Alerts:** `error-handler-workflow.json` listens on `Error Trigger` and sends an HTML incident email containing workflow ID, execution ID, failed node name, and error message.
5. **AWS Billing Alert:** Configured via AWS Budgets to notify operations if monthly spend exceeds `$5.00`.

> **[INSERT SCREENSHOT: Amazon CloudWatch Dashboard (`saas-hub-telemetry`) & `saas-hub-5xx-errors` Alarm Connected to SNS Topic]**

> **[INSERT SCREENSHOT: AWS Budgets Billing Alert Configuration]**

---

## 6. Automation (Infrastructure as Code with Terraform)

Manual cloud configuration through the AWS Console is error-prone and non-reproducible. All AWS infrastructure in **SaaS Integration Hub** is codified declaratively under `terraform/`:

- **`terraform/variables.tf`:** Defines parameterized inputs (`aws_region`, `aws_profile`, `project_prefix`, sensitive `n8n_webhook_url`, and `alert_email`), allowing isolated deployment across dev, staging, and production accounts.
- **`terraform/main.tf`:** Declares 16 managed resources across 6 logical groups:
  1. **Storage:** `aws_s3_bucket.payload_archive`, `aws_s3_bucket_public_access_block`, and `aws_s3_bucket_server_side_encryption_configuration`.
  2. **Database:** `aws_dynamodb_table.executions` (`PAY_PER_REQUEST`, hash key `id`).
  3. **Secrets:** `aws_secretsmanager_secret.n8n_webhook_url` and `aws_secretsmanager_secret_version`.
  4. **IAM:** `aws_iam_role.backend_lambda_role` and `aws_iam_role_policy.backend_least_privilege`.
  5. **Serverless Compute & API:** `archive_file.backend_zip`, `aws_lambda_function.backend`, `aws_apigatewayv2_api.http_api`, `aws_apigatewayv2_integration.lambda`, `aws_apigatewayv2_route.proxy`, `aws_apigatewayv2_stage.default`, and `aws_lambda_permission.api_gw`.
  6. **Observability:** `aws_sns_topic.alerts`, `aws_sns_topic_subscription.email`, `aws_cloudwatch_metric_alarm.api_5xx_alarm`, and `aws_cloudwatch_dashboard.main`.
- **`terraform/outputs.tf`:** Exports `api_gateway_url`, `s3_bucket_name`, `dynamodb_table_name`, `secret_name`, `lambda_function_name`, and `cloudwatch_dashboard_name`.

### Reproducible Lifecycle Commands
```bash
cd terraform
cp terraform.tfvars.example terraform.tfvars
# Populate terraform.tfvars (git-ignored) with target aws_profile, n8n_webhook_url, alert_email
terraform init
terraform plan
terraform apply
# Complete teardown when project is decommissioned:
terraform destroy
```

> **[INSERT SCREENSHOT: Terminal Output of `terraform plan` / `terraform apply` Showing Provisioned Resources]**

---

## 7. Monthly Cost Estimate (AWS Pricing Calculator) & Cost Reduction Strategies

### 7.1 Itemized Monthly Cost Estimate (`us-east-1`, AWS Pricing Calculator)

All cost projections below follow standard AWS `us-east-1` on-demand pricing and AWS Free Tier thresholds:

| AWS Service | Usage Driver | Tier A: Free Tier / Low Traffic (~10,000 req/mo) | Tier B: Production Scale (500,000 req/mo) |
|---|---|---|---|
| **AWS Lambda (`512 MB`, `~300ms` avg)** | Requests + GB-seconds compute | `$0.00` *(Free Tier: 1M req & 400k GB-s/mo)* | `~$1.35` *(500k req × $0.20/1M + 75k GB-s)* |
| **HTTP API Gateway v2** | HTTP request count (`$1.00 / 1M` req) | `$0.00` *(Free Tier: 1M HTTP API calls/mo)* | `$0.50` *(0.5M × $1.00/1M)* |
| **Amazon DynamoDB** | `PAY_PER_REQUEST` (~2 writes + 1 scan/req) | `$0.00` *(Free Tier: 25 GB & 25 WCU/RCU equiv.)* | `~$2.50` *(1M writes @ $0.625/1M + reads)* |
| **Amazon S3 (`Standard`)** | ~2 KB JSON/req (`PutObject` + storage) | `$0.00` *(Free Tier: 5 GB & 20k PUTs/mo)* | `~$2.55` *(500k PUTs @ $0.005/1k + ~1 GB)* |
| **AWS Secrets Manager** | 1 secret + API calls (cached in Lambda) | **`$0.40`** *($0.40/secret/mo after 30-day trial)* | **`$0.45`** *($0.40/secret + warm-start API calls)* |
| **Amazon CloudWatch & SNS** | 1 Dashboard, 1 Alarm, basic logs (<5 GB) | `$0.00` *(Free Tier: 3 dashboards, 10 alarms, 5 GB logs)* | `~$1.50` *(Log ingestion & metric retention)* |
| **Vercel & n8n Cloud** | Edge static hosting + workflow tier | `$0.00` *(Hobby / Starter plan)* | `$0.00 – $20.00` *(Optional Pro upgrade)* |
| **Estimated AWS Infrastructure Total** | **Monthly Cloud Spend** | **`~$0.40 / month`** | **`~$8.85 / month`** *(~$8–$15 range)* |

### 7.2 Cost-Optimization Strategies Implemented & Recommended
1. **HTTP API Gateway v2 vs. REST API v1:** Choosing HTTP API v2 reduces API Gateway per-million-request charges from `$3.50/1M` to `$1.00/1M`—an immediate **~71% cost reduction** at scale.
2. **In-Memory Secret Caching in Lambda:** Resolving `saas-hub/n8n-webhook-url` once per cold start and caching `config.webhookUrl` in `server.js` eliminates per-request Secrets Manager API fees (`$0.05` per 10,000 calls).
3. **DynamoDB On-Demand (`PAY_PER_REQUEST`):** Eliminates paying 24/7 for provisioned read/write capacity units during off-hours or between bursts.
4. **S3 Lifecycle Policies:** Applying an S3 Lifecycle rule to transition archived `payloads/` objects to **S3 Glacier Instant Retrieval** after 30 days and expire objects after 90 days caps long-term storage spend near zero.
5. **AWS Budgets Alerting & IaC Teardown:** Pairing an AWS Budgets `$5.00` threshold alert with `terraform destroy` ensures zero forgotten resources incur ongoing charges after an engagement ends.

---

## 8. Challenges Faced & Lessons Learned

### 8.1 CORS Preflight & Static Routing on Edge CDNs
- **Challenge:** Early deployments hit browser CORS preflight failures when the portal targeted unactivated test webhooks (`404` without `Access-Control-Allow-Origin`) and later encountered `404: NOT_FOUND` edge routing mismatches when the Git repository root lacked an `index.html` while the static bundle resided in `frontend/`.
- **Resolution & Lesson:** Configured explicit CORS headers at both the HTTP API Gateway v2 layer and the Express proxy (`cors`), added `frontend/vercel.json` (`{"cleanUrls": true, "trailingSlash": false}`), removed stale Vercel project links, and deployed directly from `frontend/`. **Lesson:** Always isolate static deployment roots and verify live URLs with real HTTP fetches and browser checks rather than assuming CLI success implies edge propagation.

### 8.2 Calendar Conflict Detection & Double-Submit Idempotency
- **Challenge:** In n8n, when `Google Calendar (getAll)` finds zero overlapping events in a time window, its default behavior outputs `0` items and silently terminates the remaining workflow nodes—preventing new bookings from ever reaching the `Create Event` step. Additionally, rapid double-clicks on the frontend could dispatch duplicate bookings before the first check completed.
- **Resolution & Lesson:** Enabled `alwaysOutputData: true` on `Check Existing Events` so an empty search outputs a single empty item `{}` whose missing `$json.id` routes cleanly down the `IF` False branch to create the event, while existing events route down the True branch to return `HTTP 409 Conflict`. Paired this with an `isSubmitting` lock on the frontend form. **Lesson:** Always test the zero-item edge case in visual workflow engines and enforce idempotency on both client and server.

### 8.3 Google Drive Permission Walls & External Calendar Delivery
- **Challenge:** Sharing generated Google Drive files strictly by email caused recipients signed into a secondary Google account in their browser to hit a "Request Access" screen. Similarly, relying solely on default calendar creation without `sendUpdates: "all"` delayed or suppressed `.ics` calendar invitations.
- **Resolution & Lesson:** Updated the `Share Drive File` node (`googleDrive` v3, `operation: share`) to `type: "anyone"`, `role: "reader"`, and `allowFileDiscovery: false`, and updated `Google Calendar (create)` to `sendUpdates: "all"` while embedding a URL-encoded 1-click Google Calendar template URL inside the Gmail HTML body. **Lesson:** Design external SaaS artifacts for multi-account browser realities using least-privilege read-only link sharing.

### 8.4 Serverless Burst Concurrency & Downstream Rate Limits
- **Challenge:** During the 150-request / 15-worker concurrency load test, 119 burst requests received `HTTP 503` because a newly provisioned AWS account defaults to `10` concurrent Lambda executions.
- **Resolution & Lesson:** Verified that all 31 requests reaching Lambda maintained 100% DynamoDB/S3 parity and zero double-bookings, while documenting the exact path to scale beyond 10 concurrent executions (AWS Service Quota increase + SQS buffering + DynamoDB conditional locks). **Lesson:** Load testing surfaces real account quotas early and validates graceful failure handling under pressure.

### 8.5 Strict Secret & Identifier Sanitization
- **Challenge:** Iterative development across local Docker, MCP configuration, and cloud deployments risks leaking JWT tokens, AWS account IDs, internal profile names, or personal email addresses into public Git commits.
- **Resolution & Lesson:** Enforced a strict `.gitignore`, replaced all real URLs and credential IDs with placeholders in committed config templates, stored the production webhook exclusively in AWS Secrets Manager, and ran automated regex scans across `git diff --cached` before every push.

---

## 9. Team Contributions (4 Members)

| Team Member | Role | Concrete Engineering Deliverables | Live Demo Responsibility |
|---|---|---|---|
| **Amar Yasser** | Cloud Architecture, Terraform IaC & Security Lead | Designed the 3-tier multi-cloud architecture; authored `terraform/main.tf`, `variables.tf`, `outputs.tf`; configured least-privilege IAM (`saas-hub-least-privilege`), AWS Secrets Manager, CloudWatch SNS alerting, and executed pre-commit secret audits & GitHub repository governance. | Walkthrough of Terraform IaC, IAM least-privilege policy, Secrets Manager, and security architecture. |
| **Abdallah Mohamed** | Frontend Portal, Authentication & CDN Lead | Built `frontend/index.html`, `style.css`, and `app.js` in a monochrome Swiss SaaS aesthetic (Light & Dark modes); engineered the 3-pane Cal.com-style scheduler, preset selector, timezone detection, Guest Mode (`?book=<handle>`), CSV/`.ics` export, and Vercel Edge deployment (`saas-hub-cloud.vercel.app`). | Live walkthrough of Authenticated Workspace, Dark/Light mode, Guest Booking link, and CSV/`.ics` export. |
| **Abdelrahman Ahmed** | n8n Orchestration & Google Workspace APIs Lead | Engineered `n8n-workflows/saas-hub-workflow.json` and `error-handler-workflow.json`; implemented `Google Calendar (getAll)` conflict prevention (`HTTP 409`), `sendUpdates: "all"` `.ics` invites, read-only `Google Drive` sharing (`anyone`/`reader`), and `Gmail` confirmation with 1-click Calendar link. | Demonstration of n8n Cloud execution, `409 Conflict` rejection, Google Calendar event, Drive `.md`, and Gmail delivery. |
| **Yassin Salah** | Serverless Backend, Storage, Load Testing, Monitoring & Cost Lead | Implemented the Node.js/Express + AWS SDK v3 proxy (`backend/server.js`, `lambda.js`, `test.js`) with DynamoDB logging and S3 encrypted archiving; built and ran `load-test/load-test.js` (150 requests / 15 workers); designed the CloudWatch telemetry dashboard and AWS Pricing Calculator cost model. | Live demonstration of DynamoDB records, S3 archived JSON payloads, CloudWatch dashboard/alarm, load-test results, and cost analysis. |
