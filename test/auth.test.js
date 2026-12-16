import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { after, before, beforeEach, describe, test } from "node:test";
import login from "../api/login.js";
import logout from "../api/logout.js";
import sessionHandler from "../api/session.js";
import { safeEqual } from "../lib/compare.js";
import { getAuthConfig } from "../lib/config.js";
import { loadLocalEnv, parseEnv } from "../lib/env.js";
import { hashPassword, parseHash, verifyPassword } from "../lib/password.js";
import { MAX_LOGIN_ATTEMPTS, resetLoginAttempts } from "../lib/rate-limit.js";
import {
  createSessionToken,
  readSessionToken,
  SESSION_TTL_MS,
} from "../lib/session.js";
import { safeNext } from "../src/safe-next.js";

const PASSWORD = "correct horse battery staple";
const SECRET = "test-session-secret-should-be-long-enough";

let passwordHash;
let server;
let port;

function request({ method = "GET", path = "/", headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: "127.0.0.1",
        port,
        method,
        path,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let payload = null;
          if (raw) payload = JSON.parse(raw);
          resolve({ status: res.statusCode, headers: res.headers, payload, raw });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

function call(handler, { method = "POST", headers = {}, body = "", parsed, ip = "198.51.100.20" }) {
  const chunks = !parsed && body ? [Buffer.from(body)] : [];
  const stream = Readable.from(chunks);
  stream.method = method;
  stream.headers = { "x-real-ip": ip, ...headers };
  stream.socket = { remoteAddress: "127.0.0.1" };
  if (parsed) stream.body = parsed;
  const res = {
    headersSent: false,
    statusCode: 0,
    headers: {},
    payload: "",
    writeHead(code, hdrs = {}) {
      this.statusCode = code;
      this.headersSent = true;
      for (const [key, value] of Object.entries(hdrs)) {
        this.headers[key.toLowerCase()] = value;
      }
    },
    end(chunk) {
      this.payload = chunk ? String(chunk) : "";
      this.headersSent = true;
    },
  };
  return handler(stream, res).then(() => ({
    status: res.statusCode,
    headers: res.headers,
    payload: res.payload ? JSON.parse(res.payload) : null,
    raw: res.payload,
  }));
}

describe("auth", { concurrency: false }, () => {
  before(async () => {
    passwordHash = await hashPassword(PASSWORD);
    server = createServer((req, res) => {
      const path = (req.url || "").split("?")[0];
      const handler =
        path === "/api/login" ? login : path === "/api/logout" ? logout : path === "/api/session" ? sessionHandler : null;
      if (!handler) {
        res.writeHead(404);
        res.end();
        return;
      }
      Promise.resolve(handler(req, res)).catch((error) => {
        if (!res.headersSent) {
          res.writeHead(500);
          res.end(error instanceof Error ? error.message : "error");
        }
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
  });

  after(() => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))));

  beforeEach(() => {
    process.env.ADMIN_USERNAME = "admin";
    process.env.ADMIN_PASSWORD_HASH = passwordHash;
    process.env.SESSION_SECRET = SECRET;
    delete process.env.VERCEL_ENV;
    resetLoginAttempts();
  });

  test("hashes and verifies with scrypt parameters from the script", async () => {
    assert.match(passwordHash, /^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
    assert.equal(await verifyPassword(PASSWORD, passwordHash), true);
    assert.equal(await verifyPassword("wrong horse battery staple", passwordHash), false);
    assert.equal(parseHash("not-a-hash"), null);
    assert.equal(safeEqual("admin", "admin"), true);
    assert.equal(safeEqual("admin", "Admin"), false);
    assert.equal(safeEqual("short", "much-longer"), false);
  });

  test("hash script prints a hash and keeps the password off stdout", async () => {
    const result = spawnSync(process.execPath, ["scripts/hash-password.mjs", PASSWORD], {
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    const printed = result.stdout.trim();
    assert.match(printed, /^scrypt\$16384\$8\$1\$/);
    assert.equal(result.stdout.includes(PASSWORD), false);
    assert.equal(await verifyPassword(PASSWORD, printed), true);

    const empty = spawnSync(process.execPath, ["scripts/hash-password.mjs", ""], { encoding: "utf8" });
    assert.equal(empty.status, 1);

    const fromStdin = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["scripts/hash-password.mjs"], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "";
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
      });
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout }));
      child.stdin.end(PASSWORD);
    });
    assert.equal(fromStdin.code, 0);
    assert.equal(await verifyPassword(PASSWORD, fromStdin.stdout.trim()), true);
  });

  test("env parsing keeps dollar signs and does not override the process", () => {
    const parsed = parseEnv(
      [
        "# comment",
        "export ADMIN_USERNAME=owner",
        'ADMIN_PASSWORD_HASH="scrypt$16384$8$1$salt$key"',
        "SESSION_SECRET='already quoted secret value here'",
      ].join("\n"),
    );
    assert.equal(parsed.ADMIN_USERNAME, "owner");
    assert.equal(parsed.ADMIN_PASSWORD_HASH, "scrypt$16384$8$1$salt$key");
    assert.equal(parsed.SESSION_SECRET, "already quoted secret value here");

    const dir = mkdtempSync(join(tmpdir(), "shop-notes-env-"));
    writeFileSync(join(dir, ".env"), "ADMIN_PASSWORD_HASH=from-base$1\nKEEP_ME=from-file\n");
    writeFileSync(join(dir, ".env.local"), "ADMIN_PASSWORD_HASH=scrypt$16384$8$1$salt$key\n");
    const previousHash = process.env.ADMIN_PASSWORD_HASH;
    const previousKeep = process.env.KEEP_ME;
    delete process.env.KEEP_ME;
    process.env.ADMIN_PASSWORD_HASH = "do-not-override";
    loadLocalEnv(dir);
    assert.equal(process.env.ADMIN_PASSWORD_HASH, "do-not-override");
    assert.equal(process.env.KEEP_ME, "from-file");
    process.env.ADMIN_PASSWORD_HASH = previousHash;
    if (previousKeep === undefined) delete process.env.KEEP_ME;
    else process.env.KEEP_ME = previousKeep;
  });

  test("session tokens expire, reject tampering, and follow the password hash", () => {
    const now = 1_700_000_000_000;
    const token = createSessionToken("admin", SECRET, passwordHash, now);
    assert.deepEqual(readSessionToken(token, SECRET, passwordHash, now + 1000), { username: "admin" });
    assert.equal(readSessionToken(token, SECRET, passwordHash, now + SESSION_TTL_MS), null);
    assert.equal(readSessionToken(token, "another-secret-another-secret-xx", passwordHash, now), null);
    assert.equal(readSessionToken(`${token.slice(0, -2)}aa`, SECRET, passwordHash, now), null);

    const otherHash = passwordHash.replace(/.$/, passwordHash.endsWith("a") ? "b" : "a");
    assert.equal(readSessionToken(token, SECRET, otherHash, now), null);
  });

  test("username defaults to admin and a short secret is refused", () => {
    delete process.env.ADMIN_USERNAME;
    assert.equal(getAuthConfig().username, "admin");
    process.env.SESSION_SECRET = "too-short";
    assert.throws(() => getAuthConfig(), /SESSION_SECRET/);
  });

  test("safeNext only allows same-site paths", () => {
    assert.equal(safeNext(null), "/admin");
    assert.equal(safeNext("/admin"), "/admin");
    assert.equal(safeNext("https://evil.example"), "/admin");
    assert.equal(safeNext("//evil.example"), "/admin");
    assert.equal(safeNext("/login"), "/admin");
    assert.equal(safeNext("/%2F%2Fevil.example"), "/admin");
    assert.equal(
      safeNext("/admin/projects/b1000004-b004-4004-8004-000000000004"),
      "/admin/projects/b1000004-b004-4004-8004-000000000004",
    );
    assert.equal(safeNext("https://theshopnotes.com/admin/projects/b1000004-b004-4004-8004-000000000004"), "/admin");
  });

  test("client source does not mention credential env vars", () => {
    const files = readdirSync("src");
    const combined = files.map((name) => readFileSync(join("src", name), "utf8")).join("\n");
    assert.equal(combined.includes("ADMIN_PASSWORD_HASH"), false);
    assert.equal(combined.includes("SESSION_SECRET"), false);
    assert.equal(combined.includes("lib/password"), false);
  });

  test("wrong username and wrong password look the same", async () => {
    const badUser = await call(login, {
      ip: "198.51.100.11",
      body: JSON.stringify({ username: "root", password: "not-the-password" }),
    });
    const badPassword = await call(login, {
      ip: "198.51.100.12",
      body: JSON.stringify({ username: "admin", password: "not-the-password" }),
    });
    assert.equal(badUser.status, 401);
    assert.equal(badPassword.status, 401);
    assert.equal(badUser.raw, badPassword.raw);
    assert.deepEqual(badUser.payload, { error: "Invalid username or password." });
    assert.equal(badUser.headers["set-cookie"], undefined);
    assert.equal(badPassword.headers["set-cookie"], undefined);
  });

  test("accepts a body Vercel has already parsed", async () => {
    const response = await call(login, {
      ip: "198.51.100.13",
      parsed: { username: " admin ", password: PASSWORD },
    });
    assert.equal(response.status, 200);
    assert.equal(response.payload.username, "admin");
    assert.match(response.headers["set-cookie"], /sn_session=/);
    assert.match(response.headers["set-cookie"], /HttpOnly/);
    assert.match(response.headers["set-cookie"], /SameSite=Lax/);
    assert.doesNotMatch(response.headers["set-cookie"], /Secure/);
  });

  test("sets Secure on https and on Vercel", async () => {
    const https = await call(login, {
      ip: "198.51.100.14",
      headers: { "x-forwarded-proto": "https" },
      body: JSON.stringify({ username: "admin", password: PASSWORD }),
    });
    assert.match(https.headers["set-cookie"], /Secure/);

    process.env.VERCEL_ENV = "production";
    const production = await call(login, {
      ip: "198.51.100.15",
      body: JSON.stringify({ username: "admin", password: PASSWORD }),
    });
    assert.match(production.headers["set-cookie"], /Secure/);
    delete process.env.VERCEL_ENV;
  });

  test("rejects a foreign origin, a missing config, and extra attempts", async () => {
    const forbidden = await call(login, {
      ip: "198.51.100.16",
      headers: { origin: "https://evil.example", host: "theshopnotes.com" },
      body: JSON.stringify({ username: "admin", password: PASSWORD }),
    });
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.headers["set-cookie"], undefined);

    const original = console.error;
    console.error = () => {};
    delete process.env.ADMIN_PASSWORD_HASH;
    try {
      const unavailable = await call(login, {
        ip: "198.51.100.17",
        body: JSON.stringify({ username: "admin", password: PASSWORD }),
      });
      assert.equal(unavailable.status, 500);
      assert.deepEqual(unavailable.payload, { error: "Sign-in is unavailable." });
      assert.equal(unavailable.raw.includes("ADMIN_"), false);
      assert.equal(unavailable.raw.includes(SECRET), false);
    } finally {
      console.error = original;
      process.env.ADMIN_PASSWORD_HASH = passwordHash;
    }

    const ip = "198.51.100.18";
    for (let attempt = 0; attempt < MAX_LOGIN_ATTEMPTS; attempt += 1) {
      const failed = await call(login, {
        ip,
        body: JSON.stringify({ username: "admin", password: "still-wrong" }),
      });
      assert.equal(failed.status, 401);
    }
    const limited = await call(login, {
      ip,
      body: JSON.stringify({ username: "admin", password: PASSWORD }),
    });
    assert.equal(limited.status, 429);
    assert.deepEqual(limited.payload, { error: "Too many attempts. Try again later." });
    assert.match(limited.headers["retry-after"], /^[1-9][0-9]*$/);
  });

  test("login, session, and logout work over HTTP", async () => {
    const signedIn = await request({
      method: "POST",
      path: "/api/login",
      headers: {
        "Content-Type": "application/json",
        "X-Real-Ip": "203.0.113.10",
      },
      body: JSON.stringify({ username: "admin", password: PASSWORD }),
    });
    assert.equal(signedIn.status, 200);
    assert.deepEqual(signedIn.payload, { ok: true, username: "admin" });
    const setCookie = signedIn.headers["set-cookie"];
    const cookieLine = Array.isArray(setCookie) ? setCookie[0] : setCookie;
    assert.match(cookieLine, /HttpOnly/);
    assert.match(cookieLine, /SameSite=Lax/);
    assert.match(cookieLine, /Path=\//);
    const cookie = cookieLine.split(";")[0];

    const session = await request({
      path: "/api/session",
      headers: { Cookie: cookie },
    });
    assert.equal(session.status, 200);
    assert.deepEqual(session.payload, {
      authenticated: true,
      username: "admin",
      passwordStore: "unconfigured",
    });

    const anonymous = await request({ path: "/api/session" });
    assert.equal(anonymous.status, 200);
    assert.deepEqual(anonymous.payload, { authenticated: false });

    const signedOut = await request({
      method: "POST",
      path: "/api/logout",
      headers: { Cookie: cookie },
    });
    assert.equal(signedOut.status, 200);
    const cleared = signedOut.headers["set-cookie"];
    const clearedLine = Array.isArray(cleared) ? cleared[0] : cleared;
    assert.match(clearedLine, /sn_session=/);
    assert.match(clearedLine, /Max-Age=0/);
    assert.match(clearedLine, /HttpOnly/);
  });

  test("login rejects the wrong method", async () => {
    const response = await call(login, { method: "GET", ip: "198.51.100.19" });
    assert.equal(response.status, 405);
    assert.equal(response.headers.allow, "POST");
  });
});
