#!/usr/bin/env node
"use strict";

/**
 * Zero-dependency concurrent load test script for SaaS Integration Hub.
 *
 * Examples:
 *   node load-test.js --url http://localhost:8080/healthz --method GET --concurrency 15 --requests 150
 *   node load-test.js --url https://your-cloud-run-url/api/trigger --method POST --concurrency 10 --requests 50
 */

function parseArgs(argv) {
  const args = {
    url: "http://localhost:8080/healthz",
    method: "GET",
    concurrency: 10,
    requests: 100,
    email: "loadtest@example.com",
  };

  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const val = argv[i + 1];
    if (!val) continue;
    if (key === "--url") args.url = val;
    if (key === "--method") args.method = val.toUpperCase();
    if (key === "--concurrency") args.concurrency = Math.max(1, Number(val) || 10);
    if (key === "--requests") args.requests = Math.max(1, Number(val) || 100);
    if (key === "--email") args.email = val;
  }

  return args;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function main() {
  const config = parseArgs(process.argv.slice(2));
  console.log(`Starting load test: ${config.method} ${config.url}`);
  console.log(`Total requests: ${config.requests} | Concurrency: ${config.concurrency}\n`);

  let nextIndex = 0;
  const latencies = [];
  const statusCounts = {};
  let networkErrors = 0;

  const startedAt = Date.now();

  async function worker() {
    while (true) {
      const idx = nextIndex;
      nextIndex += 1;
      if (idx >= config.requests) break;

      const reqStart = performance.now();
      try {
        const init = { method: config.method };
        if (config.method === "POST") {
          const start = new Date(Date.now() + 3600_000).toISOString();
          const end = new Date(Date.now() + 7200_000).toISOString();
          init.headers = { "Content-Type": "application/json" };
          init.body = JSON.stringify({
            name: `Load Test User ${idx + 1}`,
            email: config.email,
            eventTitle: `Load Test Event #${idx + 1}`,
            startTime: start,
            endTime: end,
            description: "Automated concurrency & auto-scaling verification",
          });
        }

        const res = await fetch(config.url, init);
        await res.arrayBuffer();
        statusCounts[res.status] = (statusCounts[res.status] || 0) + 1;
      } catch {
        networkErrors += 1;
      } finally {
        latencies.push(performance.now() - reqStart);
      }
    }
  }

  const workers = Array.from({ length: config.concurrency }, () => worker());
  await Promise.all(workers);

  const totalMs = Date.now() - startedAt;
  latencies.sort((a, b) => a - b);

  const rps = ((config.requests / totalMs) * 1000).toFixed(2);
  console.log("=== Load Test Summary ===");
  console.log(`Total Duration : ${(totalMs / 1000).toFixed(2)} s`);
  console.log(`Throughput     : ${rps} req/s`);
  console.log(`Status Codes   : ${JSON.stringify(statusCounts)}`);
  console.log(`Network Errors : ${networkErrors}`);
  console.log(`Latency min    : ${latencies[0]?.toFixed(1) || 0} ms`);
  console.log(`Latency p50    : ${percentile(latencies, 50).toFixed(1)} ms`);
  console.log(`Latency p95    : ${percentile(latencies, 95).toFixed(1)} ms`);
  console.log(`Latency p99    : ${percentile(latencies, 99).toFixed(1)} ms`);
  console.log(`Latency max    : ${latencies[latencies.length - 1]?.toFixed(1) || 0} ms`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
