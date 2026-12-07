# SaaS Integration Hub — Enterprise Architecture & Engineering Report

**Authors:** Amar Yasser, Abdallah Mohamed, Abdelrahman Ahmed  
**Version:** 1.0  
**Status:** Production Reference Architecture  
**Live Production Portal:** https://frontend-psi-lime-lvjzcajely.vercel.app

---

## 1. Executive Summary

Organizations operating across multiple cloud productivity suites face recurring operational friction when coordinating client meetings, generating standardized confirmation records, and maintaining centralized audit trails. Manual workflows across Google Calendar, Google Drive, and Gmail introduce human error, double-bookings, inconsistent file permissions, and zero observability.

**SaaS Integration Hub** is a production-grade, event-driven serverless platform that automates end-to-end scheduling and document orchestration. By decoupling a lightweight edge-hosted **Web Portal** from an **AWS Serverless Backend Proxy** and an **n8n Cloud Workflow Engine**, the system delivers:

- **Zero-overlap scheduling** via pre-booking conflict detection (`HTTP 409 Conflict`) and client-side double-submit guards.
- **Immutable auditability** via **Amazon DynamoDB** execution logs and **Amazon S3** SSE-S3 encrypted JSON payload archives.
- **Least-privilege security** via **AWS Secrets Manager**, scoped IAM policies, and read-only (`anyone`/`reader`) document link isolation.
- **Reproducible infrastructure** defined declaratively in **Terraform** with **Amazon CloudWatch** telemetry dashboards and 5xx alerting.

---

## 2. System Architecture & Topology

### 2.1 High-Level Component Diagram

```mermaid
flowchart TB
  subgraph Edge["Edge Presentation Tier"]
    Browser["Client Browser"]
    Vercel["Vercel Static Edge\n(index.html, style.css, app.js)"]
  end

  subgraph AWS["AWS Serverless Backend Tier"]
    APIGW["HTTP API Gateway v2\n(CORS + TLS Termination)"]
    Lambda["AWS Lambda\n(Node.js 20.x · Express Proxy)"]
    SM["AWS Secrets Manager\n(Webhook Endpoint Secret)"]
    DDB["Amazon DynamoDB\n(PAY_PER_REQUEST Audit Log)"]
    S3["Amazon S3\n(Private · SSE-S3 Encrypted Archive)"]
    CW["Amazon CloudWatch\n(Telemetry Dashboard & 5xx Alarm)"]
  end

  subgraph SaaS["SaaS Orchestration Tier (n8n Cloud)"]
    WH["Webhook Trigger\n(POST <N8N_WEBHOOK_ENDPOINT>)"]
    CHK["Google Calendar\n(getAll Conflict Check)"]
    IF{"Slot Occupied?"}
    RES409["Respond 409 Conflict"]
    GCAL["Google Calendar\n(Create Event · sendUpdates=all)"]
    GDRV["Google Drive\n(Create .md · Share Read-Only)"]
    GML["Gmail\n(HTML Confirmation + 1-Click Link)"]
    RES200["Respond 200 OK"]
    ERR["Error Trigger -> Gmail Ops Alert"]
  end

  Browser --> Vercel
  Vercel -->|"POST /api/trigger\nGET /healthz, /api/logs"| APIGW
  APIGW --> Lambda
  Lambda --> SM
  Lambda --> DDB
  Lambda --> S3
  Lambda --> CW
  Lambda -->|"POST JSON"| WH
  WH --> CHK --> IF
  IF -->|"Yes"| RES409
  IF -->|"No"| GCAL --> GDRV --> GML --> RES200
  WH -.->|"Unhandled Failure"| ERR
```

### 2.2 End-to-End Request Lifecycle

1. **Client Validation & Guarding:** The user submits the scheduling form. `app.js` activates an `isSubmitting` lock and disables the Submit button with a loading spinner to prevent duplicate submissions.
2. **Ingress & Payload Validation:** HTTP API Gateway v2 routes `POST /api/trigger` to the `nodejs20.x` Lambda function. `server.js` validates required fields (`name`, `email`, `eventTitle`, `startTime`, `endTime`), returning `400 Bad Request` on malformed input.
3. **Parallel Archiving & Secret Resolution:** Lambda concurrently archives the timestamped JSON payload to Amazon S3 (`payloads/<timestamp>-<uuid>.json`) and resolves the orchestration webhook URL from AWS Secrets Manager (cached in-memory for warm invocations).
4. **Initial Audit Record:** A `pending` execution record is written to DynamoDB (`id` partition key).
5. **Conflict Check & Orchestration:** Lambda forwards the payload to n8n Cloud:
   - `Google Calendar (getAll)` queries `[startTime, endTime]` with `recurringEventHandling: expand` and `alwaysOutputData: true`.
   - If any event ID is returned, n8n immediately responds `HTTP 409` (`{ status: "conflict", message: "This time slot is already booked. Please choose another time." }`).
   - Otherwise, n8n creates the calendar event (`sendUpdates: "all"`), writes a Markdown summary (`Confirmation - <name>.md`) to Google Drive, applies read-only sharing (`type: "anyone"`, `role: "reader"`, `allowFileDiscovery: false`), sends an HTML confirmation email containing both the `htmlLink` and a 1-click Google Calendar template URL, and returns `HTTP 200` with `{ status: "success", calendarLink, fileLink }`.
6. **Final Audit Update & Response:** Lambda updates the DynamoDB record with final status (`success`, `conflict`, or `error`), duration (`durationMs`), and resource links, then returns the JSON payload to the browser.

---

## 3. Serverless Compute & Persistence Design

| Layer | Technology | Configuration | Engineering Rationale |
|---|---|---|---|
| **Presentation** | HTML5 / CSS3 / Vanilla JS on Vercel | Zero-build static bundle | Sub-100ms global TTFB, zero framework overhead, pluggable `LocalAuthProvider` / `FirebaseAuthProvider` |
| **API Ingress** | AWS HTTP API Gateway v2 | `$default` proxy route, CORS enabled | Lower latency and cost than REST API v1; native TLS termination |
| **Compute** | AWS Lambda (`nodejs20.x`) | 512 MB RAM, 30s timeout, `serverless-http` | Event-driven auto-scaling; same Express app runs locally, in Docker, and on Lambda |
| **Audit Store** | Amazon DynamoDB | `PAY_PER_REQUEST`, PK `id (S)` | Zero-admin NoSQL scaling with millisecond writes for execution telemetry |
| **Payload Archive** | Amazon S3 | Private, Block Public Access, SSE-S3 (`AES256`) | Durable, encrypted compliance archive of raw request payloads |
| **Secret Store** | AWS Secrets Manager | Runtime `GetSecretValueCommand` | Eliminates hardcoded webhook URLs and credentials from source control |

---

## 4. Security, IAM Least-Privilege & Isolation

### 4.1 IAM Policy Scoping
The Lambda execution role operates under strict least privilege with four scoped statements:
- **CloudWatch Logs:** `logs:CreateLogGroup`, `logs:CreateLogStream`, `logs:PutLogEvents` restricted to `/aws/lambda/<prefix>-backend:*`.
- **S3 Payload Archive:** `s3:PutObject` restricted exclusively to `arn:aws:s3:::<archive-bucket>/payloads/*` (no `DeleteObject`, `ListBucket`, or `GetObject` granted).
- **DynamoDB Audit Log:** `dynamodb:PutItem`, `dynamodb:Scan`, `dynamodb:GetItem` restricted to the single executions table ARN.
- **Secrets Manager:** `secretsmanager:GetSecretValue` restricted to the single webhook secret ARN.

### 4.2 Document & Calendar Isolation
- **Read-Only Drive Links:** Sharing generated `.md` files with `type: "anyone"`, `role: "reader"`, and `allowFileDiscovery: false` prevents recipients from encountering Google Drive "Request Access" walls when signed into alternate browser profiles while ensuring they cannot modify or delete archived summaries.
- **Calendar Delivery:** `sendUpdates: "all"` dispatches official `.ics` invitations to attendee calendars, reinforced by a URL-encoded `https://calendar.google.com/calendar/render?action=TEMPLATE&...` 1-click fallback link in the confirmation email.

### 4.3 Source Control Hygiene
- `.gitignore` excludes `.env`, `.env.*`, `*.tfvars`, `.terraform/`, `*.tfstate*`, `node_modules/`, `.vercel/`, `.firebase/`, `service-account*.json`, and `*.pem`.
- Pre-commit diff audits verify zero AWS access keys, JWT tokens, personal emails, or internal endpoints enter Git history.

---

## 5. Infrastructure as Code (Terraform)

All cloud resources are declared in `terraform/` (`main.tf`, `variables.tf`, `outputs.tf`):
- **Deterministic Provisioning:** S3 bucket + Public Access Block + SSE-S3 encryption, DynamoDB table, Secrets Manager secret, IAM Role & inline policy, Lambda function packaged via `archive_file`, HTTP API Gateway v2 + integration/stage/permission, SNS alert topic, CloudWatch Metric Alarm (`5xx > 5` in 5 minutes), and CloudWatch Telemetry Dashboard.
- **Parameterized Environments:** `aws_region`, `aws_profile`, `project_prefix`, `n8n_webhook_url` (`sensitive = true`), and `alert_email` allow clean separation between staging and production accounts.

---

## 6. Concurrency Load-Test Benchmark & Analysis

### 6.1 Test Configuration
A zero-dependency Node.js load generator (`load-test/load-test.js`) executed a burst concurrency test against the live production endpoint (`POST <AWS_API_GATEWAY_ENDPOINT>/api/trigger`):

- **Total Requests:** `150`
- **Concurrent Workers:** `15`
- **Test Pattern:** Contended time-slot burst (exercising API Gateway, Lambda, Secrets Manager, S3, DynamoDB, n8n Cloud, and Google Calendar conflict detection simultaneously)

### 6.2 Measured Results

| Metric | Measured Value |
|---|---|
| **Total Duration** | `7.90 s` |
| **Sustained Throughput** | `18.99 req/s` |
| **Network Errors** | `0` |
| **HTTP `200 OK` (Booked)** | `1` |
| **HTTP `409 Conflict` (Blocked Overlap)** | `30` |
| **HTTP `503 Service Unavailable` (Burst Throttled)** | `119` |
| **Latency `min`** | `150.5 ms` |
| **Latency `p50` (Median)** | `174.0 ms` |
| **Latency `p95`** | `3,310.6 ms` |
| **Latency `p99`** | `4,435.9 ms` |
| **Latency `max`** | `7,365.4 ms` |
| **Persisted DynamoDB Records** | `31` (`1` success + `30` conflicts) |
| **Archived S3 Objects (`payloads/`)** | `31` |

### 6.3 Engineering Analysis & Scaling Recommendations
1. **Conflict Integrity Verified:** Under 15 concurrent workers targeting the exact same time window, exactly **1** booking succeeded (`200 OK`) and **30** concurrent executions were deterministically rejected (`409 Conflict`)—confirming zero double-bookings and 100% parity between S3 archives (`31`) and DynamoDB logs (`31`).
2. **Concurrency Throttling Behavior:** The `119` HTTP `503` responses (returning in `~150–174 ms`) reflect the default AWS Lambda unreserved concurrency ceiling (`10` concurrent executions on newly provisioned accounts) protecting downstream SaaS APIs during sudden bursts.
3. **Production Scaling Path:** For higher burst throughput (>50 req/s), request an AWS Service Quota increase for Lambda concurrent executions, introduce an **Amazon SQS** buffer queue in front of n8n Cloud for asynchronous bookings, and add a DynamoDB conditional write (`attribute_not_exists(slotKey)`) as a sub-10ms distributed lock prior to invoking Google Calendar.

---

## 7. Automated Verification & Operational Runbook

- **Backend Unit & Integration Suite:** `cd backend && npm test` verifies `/healthz`, `400` payload validation, `409` conflict propagation, and end-to-end S3/DynamoDB/n8n proxy behavior (4/4 passing).
- **Health Monitoring:** `GET <AWS_API_GATEWAY_ENDPOINT>/healthz` provides real-time service liveness and storage-mode verification, surfaced directly in the portal telemetry strip.
- **Incident Alerting:** Unhandled n8n workflow failures trigger `error-handler-workflow.json` (Gmail alert with execution ID, failed node, and error message), while API Gateway 5xx spikes trigger the CloudWatch alarm (`saas-hub-5xx-errors`).
