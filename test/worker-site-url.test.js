import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { test } from "node:test";

const TOKEN = "worker-token-at-least-32-characters-long";

function listen(host, handler) {
  return new Promise((resolve, reject) => {
    const server = createServer(handler);
    server.on("error", reject);
    server.listen(0, host, () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function stop(server) {
  server.closeAllConnections?.();
  return new Promise((resolve) => server.close(() => resolve()));
}

function runWorker(siteUrl) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["worker/index.mjs", "--once"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        SITE_URL: siteUrl,
        WORKER_TOKEN: TOKEN,
        BLOB_READ_WRITE_TOKEN: "",
        BLOB_STORE_ID: "",
      },
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, 10000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, stdout, stderr });
    });
  });
}

test("SITE_URL error names the canonical www origin", async () => {
  const worker = await runWorker("not-a-url");
  assert.notEqual(worker.status, 0);
  assert.match(worker.stderr, /https:\/\/www\.theshopnotes\.com/);
});

test("worker logs a hint on 401 after a redirect and does not resend the token", async (t) => {
  const canonicalHits = [];
  const canonical = await listen("127.0.0.2", (req, res) => {
    canonicalHits.push({
      authorization: req.headers.authorization || "",
      method: req.method,
    });
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Unauthorized." }));
  });
  const apexHits = [];
  const apex = await listen("127.0.0.1", (req, res) => {
    apexHits.push(req.headers.authorization || "");
    res.writeHead(308, {
      Location: `http://127.0.0.2:${canonical.port}${req.url}`,
    });
    res.end();
  });
  t.after(async () => {
    await stop(apex.server);
    await stop(canonical.server);
  });

  const worker = await runWorker(`http://127.0.0.1:${apex.port}`);
  assert.equal(worker.status, 1, `${worker.stdout}\n${worker.stderr}`);
  assert.match(worker.stderr, /401 after a redirect/);
  assert.match(worker.stderr, /https:\/\/www\.theshopnotes\.com/);
  assert.match(worker.stderr, /Unauthorized\./);
  assert.equal(apexHits.length, 1);
  assert.equal(apexHits[0], `Bearer ${TOKEN}`);
  assert.equal(canonicalHits.length, 1);
  assert.equal(canonicalHits[0].authorization, "");
  assert.equal(canonicalHits[0].method, "POST");
});

test("worker does not log the redirect hint on a direct 401", async (t) => {
  const hits = [];
  const server = await listen("127.0.0.1", (req, res) => {
    hits.push(req.headers.authorization || "");
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Unauthorized." }));
  });
  t.after(() => stop(server.server));

  const worker = await runWorker(`http://127.0.0.1:${server.port}`);
  assert.equal(worker.status, 1, `${worker.stdout}\n${worker.stderr}`);
  assert.doesNotMatch(worker.stderr, /401 after a redirect/);
  assert.match(worker.stderr, /Unauthorized\./);
  assert.deepEqual(hits, [`Bearer ${TOKEN}`]);
});
