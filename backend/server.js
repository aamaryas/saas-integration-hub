"use strict";

const crypto = require("crypto");
const express = require("express");
const cors = require("cors");

let DynamoDBClient;
let DynamoDBDocumentClient;
let PutCommand;
let ScanCommand;
let S3Client;
let PutObjectCommand;
let SecretsManagerClient;
let GetSecretValueCommand;

function lazyLoadAwsSdks() {
  if (!DynamoDBClient) {
    ({ DynamoDBClient } = require("@aws-sdk/client-dynamodb"));
    ({
      DynamoDBDocumentClient,
      PutCommand,
      ScanCommand,
    } = require("@aws-sdk/lib-dynamodb"));
  }
  if (!S3Client) {
    ({ S3Client, PutObjectCommand } = require("@aws-sdk/client-s3"));
  }
  if (!SecretsManagerClient) {
    ({
      SecretsManagerClient,
      GetSecretValueCommand,
    } = require("@aws-sdk/client-secrets-manager"));
  }
}

/**
 * Resolves the n8n webhook URL from N8N_WEBHOOK_URL env var or AWS Secrets Manager
 * (N8N_WEBHOOK_SECRET_ID). Never hardcodes the webhook URL.
 */
async function resolveWebhookUrl(config) {
  if (config.webhookUrl) {
    return config.webhookUrl;
  }

  if (config.webhookSecretId) {
    lazyLoadAwsSdks();
    const client = new SecretsManagerClient({ region: config.awsRegion });
    const response = await client.send(
      new GetSecretValueCommand({ SecretId: config.webhookSecretId })
    );
    const raw = response.SecretString ? response.SecretString.trim() : "";
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed.webhookUrl) {
          config.webhookUrl = parsed.webhookUrl;
          return config.webhookUrl;
        }
      } catch {
        // Plain-text secret value
      }
      config.webhookUrl = raw;
      return raw;
    }
  }

  throw new Error(
    "N8N_WEBHOOK_URL or N8N_WEBHOOK_SECRET_ID is not configured."
  );
}

/**
 * Creates a persistence adapter backed by Amazon DynamoDB & Amazon S3 when
 * USE_AWS_SERVICES=true (or running inside AWS Lambda / App Runner), or an
 * in-memory store for local development and automated unit tests.
 */
function createCloudStore(config) {
  const useAws =
    config.useAwsServices ??
    Boolean(
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
        process.env.USE_AWS_SERVICES === "true"
    );

  if (useAws) {
    lazyLoadAwsSdks();
    const ddbClient = new DynamoDBClient({ region: config.awsRegion });
    const docClient = DynamoDBDocumentClient.from(ddbClient);
    const s3Client = new S3Client({ region: config.awsRegion });

    return {
      mode: "aws",
      async saveLog(record) {
        await docClient.send(
          new PutCommand({
            TableName: config.dynamoTableName,
            Item: record,
          })
        );
      },
      async listLogs(limit = 50, filters = {}) {
        const hasFilter = Boolean(filters.ownerEmail || filters.host);
        if (!hasFilter) {
          const res = await docClient.send(
            new ScanCommand({
              TableName: config.dynamoTableName,
              Limit: limit,
            })
          );
          const items = res.Items || [];
          items.sort((a, b) =>
            String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
          );
          return items.slice(0, limit);
        }

        const collected = [];
        let exclusiveStartKey;
        for (let page = 0; page < 5 && collected.length < 500; page += 1) {
          const res = await docClient.send(
            new ScanCommand({
              TableName: config.dynamoTableName,
              ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
            })
          );
          if (Array.isArray(res.Items) && res.Items.length > 0) {
            collected.push(...res.Items);
          }
          exclusiveStartKey = res.LastEvaluatedKey;
          if (!exclusiveStartKey) break;
        }

        const scoped = collected.filter((item) => matchesScope(item, filters));
        scoped.sort((a, b) =>
          String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
        );
        return scoped.slice(0, limit);
      },
      async archivePayload(id, payload) {
        if (!config.s3BucketName) {
          return { archived: false, reason: "S3_BUCKET_NAME not set" };
        }
        const key = `payloads/${Date.now()}-${id}.json`;
        await s3Client.send(
          new PutObjectCommand({
            Bucket: config.s3BucketName,
            Key: key,
            Body: JSON.stringify(payload, null, 2),
            ContentType: "application/json",
          })
        );
        return {
          archived: true,
          s3Uri: `s3://${config.s3BucketName}/${key}`,
        };
      },
    };
  }

  const memoryLogs = [];
  const memoryArchives = [];

  return {
    mode: "local-memory",
    async saveLog(record) {
      const idx = memoryLogs.findIndex((item) => item.id === record.id);
      if (idx >= 0) {
        memoryLogs[idx] = { ...memoryLogs[idx], ...record };
      } else {
        memoryLogs.unshift(record);
      }
    },
    async listLogs(limit = 50, filters = {}) {
      const hasFilter = Boolean(filters.ownerEmail || filters.host);
      const source = hasFilter
        ? memoryLogs.filter((item) => matchesScope(item, filters))
        : memoryLogs;
      return source.slice(0, limit);
    },
    async archivePayload(id, payload) {
      const key = `payloads/${Date.now()}-${id}.json`;
      memoryArchives.push({ key, payload });
      return {
        archived: true,
        s3Uri: `local-memory://${key}`,
      };
    },
  };
}

function normalizeHostHandle(raw) {
  const cleaned = String(raw || "").trim().toLowerCase();
  if (!cleaned) return "";
  const localPart = cleaned.includes("@") ? cleaned.split("@")[0] : cleaned;
  return localPart.replace(/[^a-z0-9._-]+/g, "-");
}

function matchesScope(record, filters = {}) {
  const ownerEmail = String(filters.ownerEmail || "").trim().toLowerCase();
  const host = String(filters.host || "").trim().toLowerCase();
  if (!ownerEmail && !host) {
    return true;
  }

  const recOwner = String(record.ownerEmail || "").trim().toLowerCase();
  const recHost = String(record.hostHandle || "").trim().toLowerCase();
  const legacyEmail = String(record.email || "").trim().toLowerCase();
  const effectiveOwner = recOwner || (!recHost ? legacyEmail : "");
  const effectiveHost = recHost || normalizeHostHandle(effectiveOwner);

  if (ownerEmail) {
    if (effectiveOwner) {
      return effectiveOwner === ownerEmail;
    }
    return Boolean(effectiveHost) && effectiveHost === normalizeHostHandle(ownerEmail);
  }

  if (host.includes("@")) {
    return effectiveOwner === host || recHost === host;
  }
  return Boolean(effectiveHost) && effectiveHost === normalizeHostHandle(host);
}

function validateTriggerPayload(body) {
  if (!body || typeof body !== "object") {
    return "Request body must be a JSON object.";
  }
  const required = ["name", "email", "eventTitle", "startTime", "endTime"];
  for (const field of required) {
    if (!body[field] || String(body[field]).trim() === "") {
      return `Missing required field: ${field}`;
    }
  }
  const startMs = Date.parse(String(body.startTime).trim());
  const endMs = Date.parse(String(body.endTime).trim());
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    return "Invalid startTime or endTime format.";
  }
  if (startMs < Date.now() - 60_000) {
    return "Cannot schedule a meeting in the past. Please choose a future date and time.";
  }
  if (endMs <= startMs) {
    return "endTime must be after startTime.";
  }
  const durationMinutes = (endMs - startMs) / 60_000;
  if (durationMinutes < 5 || durationMinutes > 480) {
    return "Meeting duration must be between 5 and 480 minutes.";
  }
  return null;
}

function createApp(options = {}) {
  const config = {
    awsRegion: options.awsRegion ?? process.env.AWS_REGION ?? "us-east-1",
    s3BucketName: options.s3BucketName ?? process.env.S3_BUCKET_NAME ?? "",
    dynamoTableName:
      options.dynamoTableName ??
      process.env.DYNAMODB_TABLE_NAME ??
      "saas-hub-executions",
    webhookUrl: options.webhookUrl ?? process.env.N8N_WEBHOOK_URL ?? "",
    webhookSecretId:
      options.webhookSecretId ?? process.env.N8N_WEBHOOK_SECRET_ID ?? "",
    allowedOrigin: options.allowedOrigin ?? process.env.ALLOWED_ORIGIN ?? "*",
    useAwsServices: options.useAwsServices,
    fetchImpl: options.fetchImpl ?? fetch,
  };

  const store = options.store ?? createCloudStore(config);
  const app = express();

  app.use(
    cors({
      origin:
        config.allowedOrigin === "*" ? true : config.allowedOrigin.split(","),
    })
  );
  app.use(express.json({ limit: "1mb" }));

  app.get("/healthz", (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "saas-integration-hub-backend",
      storageMode: store.mode,
      region: config.awsRegion,
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/api/logs", async (req, res) => {
    try {
      const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
      const ownerEmail = String(req.query.ownerEmail || req.query.userId || "")
        .trim()
        .toLowerCase();
      const host = String(req.query.host || "").trim().toLowerCase();
      const rawLogs = await store.listLogs(limit, { ownerEmail, host });

      const logs =
        host && !ownerEmail
          ? rawLogs.map((item) => ({
              id: item.id,
              createdAt: item.createdAt,
              startTime: item.startTime,
              endTime: item.endTime,
              status: item.status,
              hostHandle: item.hostHandle || "",
            }))
          : rawLogs;

      res.status(200).json({ logs });
    } catch (err) {
      res.status(500).json({
        status: "error",
        message: err.message || "Failed to fetch execution logs.",
      });
    }
  });

  app.post("/api/trigger", async (req, res) => {
    const validationError = validateTriggerPayload(req.body);
    if (validationError) {
      return res.status(400).json({
        status: "error",
        error: validationError,
        message: validationError,
      });
    }

    const requestId = crypto.randomUUID();
    const startedAt = Date.now();
    const payload = {
      name: String(req.body.name).trim(),
      email: String(req.body.email).trim(),
      eventTitle: String(req.body.eventTitle).trim(),
      startTime: String(req.body.startTime).trim(),
      endTime: String(req.body.endTime).trim(),
      description: req.body.description
        ? String(req.body.description).trim()
        : "",
    };

    const ownerEmail = String(req.body.ownerEmail || req.body.userId || "")
      .trim()
      .toLowerCase();
    const rawHost = String(req.body.hostHandle || "").trim();
    const hostHandle = rawHost
      ? normalizeHostHandle(rawHost)
      : normalizeHostHandle(ownerEmail || payload.email);

    const baseRecord = {
      id: requestId,
      createdAt: new Date(startedAt).toISOString(),
      startTime: payload.startTime,
      endTime: payload.endTime,
      eventTitle: payload.eventTitle,
      email: payload.email,
      name: payload.name,
      ownerEmail,
      hostHandle,
      status: "pending",
      calendarLink: "",
      fileLink: "",
      s3Uri: "",
      durationMs: 0,
      details: "Dispatched to n8n",
    };

    try {
      const [archiveResult, webhookUrl] = await Promise.all([
        store.archivePayload(requestId, {
          requestId,
          receivedAt: baseRecord.createdAt,
          ownerEmail,
          hostHandle,
          payload,
        }),
        resolveWebhookUrl(config),
      ]);

      baseRecord.s3Uri = archiveResult.s3Uri || "";
      await store.saveLog(baseRecord);

      const n8nResp = await config.fetchImpl(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const rawText = await n8nResp.text();
      let n8nData = {};
      try {
        n8nData = rawText ? JSON.parse(rawText) : {};
      } catch {
        n8nData = { raw: rawText };
      }

      const durationMs = Date.now() - startedAt;

      if (n8nResp.status === 409 || n8nData.status === "conflict") {
        const conflictMsg =
          n8nData.message ||
          "This time slot is already booked. Please choose another time.";
        await store.saveLog({
          ...baseRecord,
          status: "conflict",
          durationMs,
          details: conflictMsg,
        });
        return res.status(409).json({
          status: "conflict",
          requestId,
          s3Uri: baseRecord.s3Uri,
          message: conflictMsg,
        });
      }

      if (!n8nResp.ok) {
        const errorMessage =
          n8nData.message || `n8n webhook returned HTTP ${n8nResp.status}`;
        await store.saveLog({
          ...baseRecord,
          status: "error",
          durationMs,
          details: errorMessage,
        });
        return res.status(502).json({
          status: "error",
          requestId,
          s3Uri: baseRecord.s3Uri,
          message: errorMessage,
        });
      }

      const successResponse = {
        status: n8nData.status || "success",
        requestId,
        calendarLink: n8nData.calendarLink || "",
        fileLink: n8nData.fileLink || "",
        s3Uri: baseRecord.s3Uri,
        durationMs,
      };

      await store.saveLog({
        ...baseRecord,
        status: "success",
        calendarLink: successResponse.calendarLink,
        fileLink: successResponse.fileLink,
        durationMs,
        details: "Completed via AWS Backend Proxy",
      });

      return res.status(200).json(successResponse);
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      const message = err.message || "Internal proxy error.";
      await store
        .saveLog({
          ...baseRecord,
          status: "error",
          durationMs,
          details: message,
        })
        .catch(() => {});

      return res.status(500).json({
        status: "error",
        requestId,
        message,
      });
    }
  });

  return app;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8080);
  const app = createApp();
  app.listen(port, () => {
    console.log(`SaaS Hub AWS Backend listening on port ${port}`);
  });
}

module.exports = { createApp, validateTriggerPayload };
