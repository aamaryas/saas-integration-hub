"use strict";

const crypto = require("crypto");
const express = require("express");
const cors = require("cors");

let Firestore;
let Storage;
let SecretManagerServiceClient;

function lazyLoadGcpSdks() {
  if (!Firestore) ({ Firestore } = require("@google-cloud/firestore"));
  if (!Storage) ({ Storage } = require("@google-cloud/storage"));
  if (!SecretManagerServiceClient) {
    ({ SecretManagerServiceClient } = require("@google-cloud/secret-manager"));
  }
}

/**
 * Resolves the n8n webhook URL from environment variables (injected by Cloud Run Secret Manager)
 * or directly via the Secret Manager API when N8N_WEBHOOK_SECRET_NAME is configured.
 */
async function resolveWebhookUrl(config) {
  if (config.webhookUrl) {
    return config.webhookUrl;
  }

  if (config.webhookSecretName) {
    lazyLoadGcpSdks();
    const client = new SecretManagerServiceClient();
    const [version] = await client.accessSecretVersion({
      name: config.webhookSecretName,
    });
    const secretValue = version.payload?.data?.toString("utf8")?.trim();
    if (secretValue) {
      config.webhookUrl = secretValue;
      return secretValue;
    }
  }

  throw new Error(
    "N8N_WEBHOOK_URL (or N8N_WEBHOOK_SECRET_NAME) is not configured."
  );
}

/**
 * Creates a storage/database adapter backed by GCP Firestore & GCS in Cloud Run,
 * or an in-memory store for local development and automated tests.
 */
function createCloudStore(config) {
  const useGcp =
    config.useGcpServices ??
    Boolean(process.env.K_SERVICE || process.env.USE_GCP_SERVICES === "true");

  if (useGcp) {
    lazyLoadGcpSdks();
    const firestore = new Firestore({
      projectId: config.projectId || undefined,
    });
    const storage = new Storage({
      projectId: config.projectId || undefined,
    });

    return {
      mode: "gcp",
      async saveLog(record) {
        await firestore
          .collection(config.firestoreCollection)
          .doc(record.id)
          .set(record, { merge: true });
      },
      async listLogs(limit = 50) {
        const snap = await firestore
          .collection(config.firestoreCollection)
          .orderBy("createdAt", "desc")
          .limit(limit)
          .get();
        return snap.docs.map((doc) => doc.data());
      },
      async archivePayload(id, payload) {
        if (!config.gcsBucketName) {
          return { archived: false, reason: "GCS_BUCKET_NAME not set" };
        }
        const datePrefix = new Date().toISOString().slice(0, 10);
        const objectPath = `requests/${datePrefix}/${Date.now()}_${id}.json`;
        const file = storage.bucket(config.gcsBucketName).file(objectPath);
        await file.save(JSON.stringify(payload, null, 2), {
          contentType: "application/json",
          resumable: false,
        });
        return {
          archived: true,
          gcsUri: `gs://${config.gcsBucketName}/${objectPath}`,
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
    async listLogs(limit = 50) {
      return memoryLogs.slice(0, limit);
    },
    async archivePayload(id, payload) {
      const datePrefix = new Date().toISOString().slice(0, 10);
      const objectPath = `requests/${datePrefix}/${Date.now()}_${id}.json`;
      memoryArchives.push({ objectPath, payload });
      return {
        archived: true,
        gcsUri: `local-memory://${objectPath}`,
      };
    },
  };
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
  return null;
}

function createApp(options = {}) {
  const config = {
    projectId: options.projectId ?? process.env.GCP_PROJECT_ID ?? "",
    gcsBucketName: options.gcsBucketName ?? process.env.GCS_BUCKET_NAME ?? "",
    firestoreCollection:
      options.firestoreCollection ??
      process.env.FIRESTORE_COLLECTION ??
      "executions",
    webhookUrl: options.webhookUrl ?? process.env.N8N_WEBHOOK_URL ?? "",
    webhookSecretName:
      options.webhookSecretName ?? process.env.N8N_WEBHOOK_SECRET_NAME ?? "",
    allowedOrigin: options.allowedOrigin ?? process.env.ALLOWED_ORIGIN ?? "*",
    useGcpServices: options.useGcpServices,
    fetchImpl: options.fetchImpl ?? fetch,
  };

  const store = options.store ?? createCloudStore(config);
  const app = express();

  app.use(
    cors({
      origin: config.allowedOrigin === "*" ? true : config.allowedOrigin.split(","),
    })
  );
  app.use(express.json({ limit: "1mb" }));

  app.get("/healthz", (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "saas-integration-hub-backend",
      storageMode: store.mode,
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/api/logs", async (req, res) => {
    try {
      const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
      const logs = await store.listLogs(limit);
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
      return res.status(400).json({ status: "error", message: validationError });
    }

    const requestId = crypto.randomUUID();
    const startedAt = Date.now();
    const payload = {
      name: String(req.body.name).trim(),
      email: String(req.body.email).trim(),
      eventTitle: String(req.body.eventTitle).trim(),
      startTime: String(req.body.startTime).trim(),
      endTime: String(req.body.endTime).trim(),
      description: req.body.description ? String(req.body.description).trim() : "",
    };

    const baseRecord = {
      id: requestId,
      createdAt: new Date(startedAt).toISOString(),
      eventTitle: payload.eventTitle,
      email: payload.email,
      name: payload.name,
      status: "pending",
      calendarLink: "",
      fileLink: "",
      gcsUri: "",
      durationMs: 0,
      details: "Dispatched to n8n",
    };

    try {
      const [archiveResult, webhookUrl] = await Promise.all([
        store.archivePayload(requestId, { requestId, receivedAt: baseRecord.createdAt, payload }),
        resolveWebhookUrl(config),
      ]);

      baseRecord.gcsUri = archiveResult.gcsUri || "";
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
          gcsUri: baseRecord.gcsUri,
          message: errorMessage,
        });
      }

      const successResponse = {
        status: n8nData.status || "success",
        requestId,
        calendarLink: n8nData.calendarLink || "",
        fileLink: n8nData.fileLink || "",
        gcsUri: baseRecord.gcsUri,
        durationMs,
      };

      await store.saveLog({
        ...baseRecord,
        status: "success",
        calendarLink: successResponse.calendarLink,
        fileLink: successResponse.fileLink,
        durationMs,
        details: "Completed via Cloud Backend Proxy",
      });

      return res.status(200).json(successResponse);
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      const message = err.message || "Internal proxy error.";
      await store.saveLog({
        ...baseRecord,
        status: "error",
        durationMs,
        details: message,
      }).catch(() => {});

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
    console.log(`SaaS Hub Backend listening on port ${port}`);
  });
}

module.exports = { createApp, validateTriggerPayload };
