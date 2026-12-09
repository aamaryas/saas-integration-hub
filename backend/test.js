"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const { createApp } = require("./server");

async function startTestServer(options = {}) {
  const app = createApp({ useAwsServices: false, ...options });
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

describe("SaaS Integration Hub AWS Backend Proxy", () => {
  it("returns 200 on /healthz", async () => {
    const { server, baseUrl } = await startTestServer();
    try {
      const res = await fetch(`${baseUrl}/healthz`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.status, "ok");
      assert.equal(body.storageMode, "local-memory");
    } finally {
      server.close();
    }
  });

  it("rejects invalid payloads with 400", async () => {
    const { server, baseUrl } = await startTestServer({
      webhookUrl: "https://example.invalid/webhook",
    });
    try {
      const res = await fetch(`${baseUrl}/api/trigger`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Only Name" }),
      });
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.status, "error");
    } finally {
      server.close();
    }
  });

  it("rejects past startTime timestamps with 400 without calling n8n", async () => {
    let calledWebhook = false;
    const { server, baseUrl } = await startTestServer({
      webhookUrl: "https://example.invalid/webhook",
      fetchImpl: async () => {
        calledWebhook = true;
        return new Response("{}", { status: 200 });
      },
    });
    try {
      const pastStart = new Date(Date.now() - 2 * 3600_000).toISOString();
      const pastEnd = new Date(Date.now() - 1 * 3600_000).toISOString();
      const res = await fetch(`${baseUrl}/api/trigger`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Alex Rivera",
          email: "alex@example.com",
          eventTitle: "Past Meeting Attempt",
          startTime: pastStart,
          endTime: pastEnd,
        }),
      });
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.status, "error");
      assert.match(body.error, /Cannot schedule a meeting in the past/i);
      assert.equal(calledWebhook, false);
    } finally {
      server.close();
    }
  });

  it("rejects durations outside 5-480 minutes with 400", async () => {
    const { server, baseUrl } = await startTestServer({
      webhookUrl: "https://example.invalid/webhook",
    });
    try {
      const baseMs = Date.now() + 24 * 3600_000;
      const shortRes = await fetch(`${baseUrl}/api/trigger`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Alex Rivera",
          email: "alex@example.com",
          eventTitle: "Too Short",
          startTime: new Date(baseMs).toISOString(),
          endTime: new Date(baseMs + 2 * 60_000).toISOString(),
        }),
      });
      assert.equal(shortRes.status, 400);

      const longRes = await fetch(`${baseUrl}/api/trigger`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Alex Rivera",
          email: "alex@example.com",
          eventTitle: "Too Long",
          startTime: new Date(baseMs).toISOString(),
          endTime: new Date(baseMs + 600 * 60_000).toISOString(),
        }),
      });
      assert.equal(longRes.status, 400);
    } finally {
      server.close();
    }
  });

  it("accepts any 24-hour start time (e.g. 22:15) with custom 45m duration", async () => {
    const mockFetch = async () =>
      new Response(
        JSON.stringify({
          status: "success",
          calendarLink: "https://calendar.google.com/event?eid=late123",
          fileLink: "https://drive.google.com/file/d/late456/view",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );

    const { server, baseUrl } = await startTestServer({
      webhookUrl: "https://workflows.example.internal/webhook/saas-hub-trigger",
      fetchImpl: mockFetch,
    });

    try {
      const d = new Date(Date.now() + 48 * 3600_000);
      d.setUTCHours(22, 15, 0, 0);
      const res = await fetch(`${baseUrl}/api/trigger`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Alex Rivera",
          email: "alex@example.com",
          eventTitle: "Late Night Sync",
          startTime: d.toISOString(),
          endTime: new Date(d.getTime() + 45 * 60_000).toISOString(),
        }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.status, "success");
    } finally {
      server.close();
    }
  });

  it("propagates 409 conflict when calendar slot is already booked", async () => {
    const mockFetch = async () =>
      new Response(
        JSON.stringify({
          status: "conflict",
          message: "This time slot is already booked. Please choose another time.",
        }),
        { status: 409, headers: { "Content-Type": "application/json" } }
      );

    const { server, baseUrl } = await startTestServer({
      webhookUrl: "https://workflows.example.internal/webhook/saas-hub-trigger",
      fetchImpl: mockFetch,
    });

    try {
      const futureStart = new Date(Date.now() + 24 * 3600_000).toISOString();
      const futureEnd = new Date(Date.now() + 25 * 3600_000).toISOString();
      const res = await fetch(`${baseUrl}/api/trigger`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Alex Rivera",
          email: "alex@example.com",
          eventTitle: "Duplicate Slot Test",
          startTime: futureStart,
          endTime: futureEnd,
        }),
      });
      assert.equal(res.status, 409);
      const body = await res.json();
      assert.equal(body.status, "conflict");
    } finally {
      server.close();
    }
  });

  it("archives payload to S3 store, forwards to n8n webhook, logs to DynamoDB store, and returns links", async () => {
    let forwardedUrl = "";
    let forwardedPayload = null;

    const mockFetch = async (url, init) => {
      forwardedUrl = url;
      forwardedPayload = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          status: "success",
          calendarLink: "https://calendar.google.com/event?eid=evt123",
          fileLink: "https://drive.google.com/file/d/doc456/view",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const { server, baseUrl } = await startTestServer({
      webhookUrl: "https://workflows.example.internal/webhook/saas-hub-trigger",
      fetchImpl: mockFetch,
    });

    try {
      const futureStart = new Date(Date.now() + 26 * 3600_000).toISOString();
      const futureEnd = new Date(Date.now() + 27 * 3600_000).toISOString();
      const res = await fetch(`${baseUrl}/api/trigger`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Alex Rivera",
          email: "alex@example.com",
          eventTitle: "Quarterly Enterprise Sync",
          startTime: futureStart,
          endTime: futureEnd,
          description: "AWS architecture walkthrough",
        }),
      });

      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.status, "success");
      assert.equal(body.calendarLink, "https://calendar.google.com/event?eid=evt123");
      assert.equal(body.fileLink, "https://drive.google.com/file/d/doc456/view");
      assert.ok(body.s3Uri.startsWith("local-memory://payloads/"));
      assert.equal(forwardedUrl, "https://workflows.example.internal/webhook/saas-hub-trigger");
      assert.equal(forwardedPayload.eventTitle, "Quarterly Enterprise Sync");

      const logsRes = await fetch(`${baseUrl}/api/logs`);
      assert.equal(logsRes.status, 200);
      const logsBody = await logsRes.json();
      assert.equal(logsBody.logs.length, 1);
      assert.equal(logsBody.logs[0].status, "success");
      assert.equal(logsBody.logs[0].eventTitle, "Quarterly Enterprise Sync");
    } finally {
      server.close();
    }
  });
});
