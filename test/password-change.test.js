import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { after, before, beforeEach, describe, test } from "node:test";
import changePassword, {
  CURRENT_WRONG,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  MISMATCH,
  SESSION_REQUIRED,
  TOO_LONG,
  TOO_SHORT,
} from "../api/change-password.js";
import login from "../api/login.js";
import sessionHandler from "../api/session.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import {
  PASSWORD_BLOB_PATH,
  STORE_FAILED,
  STORE_UNCONFIGURED,
  setBlobClientForTests,
} from "../lib/password-store.js";
import {
  MAX_LOGIN_ATTEMPTS,
  loginAllowed,
  passwordChangeAllowed,
  recordLoginFailure,
  resetLoginAttempts,
  resetPasswordChangeAttempts,
} from "../lib/rate-limit.js";

const PASSWORD = "correct horse battery staple";
const NEXT_PASSWORD = "new horse battery staple";
const SECRET = "test-session-secret-should-be-long-enough";

let passwordHash;
let dir;
let storeFile;

function call(handler, { method = "POST", headers = {}, body = "", parsed, ip = "198.51.100.80" } = {}) {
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

function cookieFrom(response) {
  const raw = response.headers["set-cookie"];
  assert.equal(typeof raw, "string");
  return raw.split(";")[0];
}

function memoryBlob() {
  const objects = new Map();
  const calls = [];
  return {
    calls,
    async get(pathname, options) {
      calls.push({ op: "get", pathname, options: { ...options } });
      const body = objects.get(pathname);
      if (body == null) return null;
      return { statusCode: 200, stream: new Blob([body]).stream() };
    },
    async put(pathname, body, options) {
      const text = String(body);
      calls.push({ op: "put", pathname, body: text, options: { ...options } });
      objects.set(pathname, text);
      return { pathname };
    },
  };
}

describe("password change", { concurrency: false }, () => {
  before(async () => {
    passwordHash = await hashPassword(PASSWORD);
    dir = mkdtempSync(join(tmpdir(), "shop-notes-pw-"));
  });

  after(() => {
    setBlobClientForTests(null);
    rmSync(dir, { recursive: true, force: true });
  });

  beforeEach(() => {
    process.env.ADMIN_USERNAME = "admin";
    process.env.ADMIN_PASSWORD_HASH = passwordHash;
    process.env.SESSION_SECRET = SECRET;
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    delete process.env.BLOB_STORE_ID;
    delete process.env.BLOB_READ_WRITE_TOKEN;
    delete process.env.BLOB_ACCESS;
    storeFile = join(dir, `admin-password-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
    process.env.PASSWORD_STORE_FILE = storeFile;
    setBlobClientForTests(null);
    resetLoginAttempts();
    resetPasswordChangeAttempts();
  });

  test("profile is a signed-in menu item and the page is routed", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    const shell = readFileSync("src/Shell.jsx", "utf8");
    const profile = readFileSync("src/Profile.jsx", "utf8");
    const devApi = readFileSync("lib/dev-api.js", "utf8");

    assert.match(app, /path === "\/profile"/);
    assert.match(shell, /loggedIn \? \([\s\S]*<AdminMenu/);
    assert.match(shell, /href="\/projects"/);
    assert.match(shell, /href="\/admin"/);
    assert.match(shell, /href="\/profile"/);
    assert.match(shell, />\s*Projects\s*</);
    assert.match(shell, />\s*Profile\s*</);
    assert.equal(shell.includes("password-hash"), false);
    assert.match(devApi, /\/api\/change-password/);
    assert.match(profile, /Change password/);
    assert.match(profile, /Current password/);
    assert.match(profile, /Confirm new password/);
    assert.match(profile, /autoComplete="current-password"/);
    assert.match(profile, /autoComplete="new-password"/);
    assert.match(profile, /<dialog/);
    assert.equal(profile.includes(STORE_UNCONFIGURED), true);
    assert.equal(profile.includes("ADMIN_PASSWORD_HASH"), false);
    assert.equal(profile.includes("SESSION_SECRET"), false);
  });

  test("saves a hash, keeps this session, and uses it for the next login", async () => {
    const signedIn = await call(login, {
      ip: "198.51.100.81",
      headers: { origin: "http://127.0.0.1:5173", host: "127.0.0.1:5173" },
      body: JSON.stringify({ username: "admin", password: PASSWORD }),
    });
    assert.equal(signedIn.status, 200);
    const oldCookie = cookieFrom(signedIn);

    process.env.VERCEL_ENV = "preview";
    const changed = await call(changePassword, {
      ip: "198.51.100.81",
      headers: {
        origin: "http://127.0.0.1:5173",
        host: "127.0.0.1:5173",
        cookie: oldCookie,
      },
      body: JSON.stringify({
        currentPassword: PASSWORD,
        newPassword: NEXT_PASSWORD,
        confirmPassword: NEXT_PASSWORD,
      }),
    });
    delete process.env.VERCEL_ENV;

    assert.equal(changed.status, 200);
    assert.deepEqual(changed.payload, { ok: true });
    assert.equal(changed.raw.includes(NEXT_PASSWORD), false);
    assert.equal(changed.raw.includes(PASSWORD), false);
    assert.match(changed.headers["set-cookie"], /HttpOnly/);
    assert.match(changed.headers["set-cookie"], /SameSite=Lax/);
    assert.match(changed.headers["set-cookie"], /Secure/);
    const newCookie = cookieFrom(changed);
    assert.notEqual(newCookie, oldCookie);

    const stored = readFileSync(storeFile, "utf8");
    const record = JSON.parse(stored);
    assert.equal(Object.keys(record).sort().join(), "hash,updatedAt");
    assert.equal(await verifyPassword(NEXT_PASSWORD, record.hash), true);
    assert.equal(await verifyPassword(PASSWORD, record.hash), false);
    assert.equal(stored.includes(NEXT_PASSWORD), false);
    assert.equal(stored.includes(PASSWORD), false);
    assert.equal(changed.raw.includes(record.hash), false);
    assert.equal(statSync(storeFile).mode & 0o777, 0o600);
    assert.equal(process.env.ADMIN_PASSWORD_HASH, passwordHash);

    const stillIn = await call(sessionHandler, {
      method: "GET",
      headers: { cookie: newCookie },
    });
    assert.equal(stillIn.status, 200);
    assert.equal(stillIn.payload.authenticated, true);
    assert.equal(stillIn.payload.passwordStore, "ready");

    const oldSession = await call(sessionHandler, {
      method: "GET",
      headers: { cookie: oldCookie },
    });
    assert.deepEqual(oldSession.payload, { authenticated: false });

    const oldLogin = await call(login, {
      ip: "198.51.100.82",
      body: JSON.stringify({ username: "admin", password: PASSWORD }),
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await call(login, {
      ip: "198.51.100.83",
      body: JSON.stringify({ username: "admin", password: NEXT_PASSWORD }),
    });
    assert.equal(newLogin.status, 200);
    assert.equal(newLogin.payload.username, "admin");

    unlinkSync(storeFile);
    const restored = await call(login, {
      ip: "198.51.100.84",
      body: JSON.stringify({ username: "admin", password: PASSWORD }),
    });
    assert.equal(restored.status, 200);
    const retired = await call(login, {
      ip: "198.51.100.85",
      body: JSON.stringify({ username: "admin", password: NEXT_PASSWORD }),
    });
    assert.equal(retired.status, 401);
  });

  test("rejects a mismatch, a short password, a long password, and a wrong current password", async () => {
    const signedIn = await call(login, {
      ip: "198.51.100.86",
      parsed: { username: "admin", password: PASSWORD },
    });
    const cookie = cookieFrom(signedIn);
    const headers = { cookie };

    const mismatch = await call(changePassword, {
      ip: "198.51.100.87",
      headers,
      parsed: { currentPassword: PASSWORD, newPassword: "12345678", confirmPassword: "12345679" },
    });
    const short = await call(changePassword, {
      ip: "198.51.100.87",
      headers,
      body: JSON.stringify({
        currentPassword: PASSWORD,
        newPassword: "a".repeat(MIN_PASSWORD_LENGTH - 1),
        confirmPassword: "a".repeat(MIN_PASSWORD_LENGTH - 1),
      }),
    });
    const longPassword = "b".repeat(MAX_PASSWORD_LENGTH + 1);
    const long = await call(changePassword, {
      ip: "198.51.100.87",
      headers,
      body: JSON.stringify({
        currentPassword: PASSWORD,
        newPassword: longPassword,
        confirmPassword: longPassword,
      }),
    });
    const wrong = await call(changePassword, {
      ip: "198.51.100.87",
      headers,
      parsed: { currentPassword: "not-the-password", newPassword: "12345678", confirmPassword: "12345678" },
    });
    const logs = [];
    const original = console.error;
    console.error = (...args) => logs.push(args.join(" "));
    let eight;
    try {
      eight = await call(changePassword, {
        ip: "198.51.100.88",
        headers,
        body: JSON.stringify({
          currentPassword: PASSWORD,
          newPassword: "12345678",
          confirmPassword: "12345678",
        }),
      });
    } finally {
      console.error = original;
    }

    assert.equal(mismatch.status, 400);
    assert.equal(mismatch.payload.error, MISMATCH);
    assert.equal(short.status, 400);
    assert.equal(short.payload.error, TOO_SHORT);
    assert.equal(long.status, 400);
    assert.equal(long.payload.error, TOO_LONG);
    assert.equal(long.raw.includes(longPassword), false);
    assert.equal(wrong.status, 401);
    assert.equal(wrong.payload.error, CURRENT_WRONG);
    assert.equal(wrong.headers["set-cookie"], undefined);
    assert.equal(eight.status, 200);
    assert.equal(logs.some((line) => line.includes(PASSWORD) || line.includes("12345678")), false);
    assert.equal(await verifyPassword("12345678", JSON.parse(readFileSync(storeFile, "utf8")).hash), true);
  });

  test("says the store is missing and does not change the env password", async () => {
    delete process.env.PASSWORD_STORE_FILE;
    const signedIn = await call(login, {
      ip: "198.51.100.89",
      body: JSON.stringify({ username: "admin", password: PASSWORD }),
    });
    assert.equal(signedIn.payload.ok, true);
    const session = await call(sessionHandler, {
      method: "GET",
      headers: { cookie: cookieFrom(signedIn) },
    });
    assert.equal(session.payload.passwordStore, "unconfigured");

    const changed = await call(changePassword, {
      ip: "198.51.100.89",
      headers: { cookie: cookieFrom(signedIn) },
      body: JSON.stringify({
        currentPassword: PASSWORD,
        newPassword: NEXT_PASSWORD,
        confirmPassword: NEXT_PASSWORD,
      }),
    });
    assert.equal(changed.status, 503);
    assert.equal(changed.payload.error, STORE_UNCONFIGURED);
    assert.equal(changed.headers["set-cookie"], undefined);
    assert.equal(changed.raw.includes(NEXT_PASSWORD), false);

    const stillOld = await call(login, {
      ip: "198.51.100.90",
      body: JSON.stringify({ username: "admin", password: PASSWORD }),
    });
    assert.equal(stillOld.status, 200);
  });

  test("ignores a local file when running on Vercel without Blob credentials", async () => {
    const override = await hashPassword(NEXT_PASSWORD);
    process.env.PASSWORD_STORE_FILE = storeFile;
    const { writeFileSync } = await import("node:fs");
    writeFileSync(storeFile, JSON.stringify({ hash: override, updatedAt: "2026-01-01T00:00:00.000Z" }));
    process.env.VERCEL = "1";

    const signedIn = await call(login, {
      ip: "198.51.100.91",
      body: JSON.stringify({ username: "admin", password: PASSWORD }),
    });
    assert.equal(signedIn.status, 200);
    const changed = await call(changePassword, {
      ip: "198.51.100.91",
      headers: { cookie: cookieFrom(signedIn) },
      parsed: {
        currentPassword: PASSWORD,
        newPassword: "87654321",
        confirmPassword: "87654321",
      },
    });
    assert.equal(changed.status, 503);
    assert.equal(changed.payload.error, STORE_UNCONFIGURED);
    assert.equal(JSON.parse(readFileSync(storeFile, "utf8")).hash, override);
  });

  test("locks password changes after 5 failures without locking login", async () => {
    const signedIn = await call(login, {
      ip: "198.51.100.92",
      body: JSON.stringify({ username: "admin", password: PASSWORD }),
    });
    const cookie = cookieFrom(signedIn);
    const ip = "198.51.100.93";
    for (let attempt = 0; attempt < MAX_LOGIN_ATTEMPTS; attempt += 1) {
      const failed = await call(changePassword, {
        ip,
        headers: { cookie },
        body: JSON.stringify({
          currentPassword: `wrong-${attempt}`,
          newPassword: "12345678",
          confirmPassword: "12345678",
        }),
      });
      assert.equal(failed.status, 401);
    }
    const limited = await call(changePassword, {
      ip,
      headers: { cookie },
      body: JSON.stringify({
        currentPassword: PASSWORD,
        newPassword: NEXT_PASSWORD,
        confirmPassword: NEXT_PASSWORD,
      }),
    });
    assert.equal(limited.status, 429);
    assert.deepEqual(limited.payload, { error: "Too many attempts. Try again later." });
    assert.match(limited.headers["retry-after"], /^[1-9][0-9]*$/);
    assert.equal(limited.headers["set-cookie"], undefined);
    assert.equal(loginAllowed(ip), true);
    assert.equal(passwordChangeAllowed(ip), false);

    const loginIp = "198.51.100.94";
    for (let attempt = 0; attempt < MAX_LOGIN_ATTEMPTS; attempt += 1) recordLoginFailure(loginIp);
    assert.equal(loginAllowed(loginIp), false);
    const changed = await call(changePassword, {
      ip: loginIp,
      headers: { cookie },
      body: JSON.stringify({
        currentPassword: PASSWORD,
        newPassword: "abcdefgh",
        confirmPassword: "abcdefgh",
      }),
    });
    assert.equal(changed.status, 200);
    assert.equal(await verifyPassword("abcdefgh", JSON.parse(readFileSync(storeFile, "utf8")).hash), true);
  });

  test("requires a session and the same origin, and rejects the wrong method", async () => {
    const anonymous = await call(changePassword, {
      ip: "198.51.100.95",
      body: JSON.stringify({
        currentPassword: PASSWORD,
        newPassword: NEXT_PASSWORD,
        confirmPassword: NEXT_PASSWORD,
      }),
    });
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.payload.error, SESSION_REQUIRED);
    assert.equal(anonymous.headers["set-cookie"], undefined);

    const signedIn = await call(login, {
      ip: "198.51.100.96",
      body: JSON.stringify({ username: "admin", password: PASSWORD }),
    });
    const forbidden = await call(changePassword, {
      ip: "198.51.100.96",
      headers: {
        origin: "https://evil.example",
        host: "theshopnotes.com",
        cookie: cookieFrom(signedIn),
      },
      body: JSON.stringify({
        currentPassword: PASSWORD,
        newPassword: NEXT_PASSWORD,
        confirmPassword: NEXT_PASSWORD,
      }),
    });
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.raw.includes(PASSWORD), false);
    assert.equal(passwordChangeAllowed("198.51.100.96"), true);

    const method = await call(changePassword, { method: "GET", ip: "198.51.100.97" });
    assert.equal(method.status, 405);
    assert.equal(method.headers.allow, "POST");
  });

  test("writes a private blob and reads it back for the next login", async () => {
    delete process.env.PASSWORD_STORE_FILE;
    process.env.BLOB_READ_WRITE_TOKEN = "test-token-not-a-real-secret";
    process.env.BLOB_ACCESS = "private";
    const blob = memoryBlob();
    setBlobClientForTests(blob);

    const signedIn = await call(login, {
      ip: "198.51.100.98",
      body: JSON.stringify({ username: "admin", password: PASSWORD }),
    });
    assert.equal(signedIn.status, 200);
    const changed = await call(changePassword, {
      ip: "198.51.100.98",
      headers: { cookie: cookieFrom(signedIn) },
      body: JSON.stringify({
        currentPassword: PASSWORD,
        newPassword: NEXT_PASSWORD,
        confirmPassword: NEXT_PASSWORD,
      }),
    });
    assert.equal(changed.status, 200);
    const put = blob.calls.find((entry) => entry.op === "put");
    const gets = blob.calls.filter((entry) => entry.op === "get");
    assert.ok(put);
    assert.equal(put.pathname, PASSWORD_BLOB_PATH);
    assert.equal(put.options.access, "private");
    assert.equal(put.options.allowOverwrite, true);
    assert.equal(put.options.addRandomSuffix, false);
    assert.equal(put.body.includes(NEXT_PASSWORD), false);
    assert.equal(await verifyPassword(NEXT_PASSWORD, JSON.parse(put.body).hash), true);
    assert.ok(gets.every((entry) => entry.options.access === "private" && entry.options.useCache === false));
    assert.ok(gets.every((entry) => entry.pathname === PASSWORD_BLOB_PATH));

    const next = await call(login, {
      ip: "198.51.100.99",
      body: JSON.stringify({ username: "admin", password: NEXT_PASSWORD }),
    });
    assert.equal(next.status, 200);
    const previous = await call(login, {
      ip: "198.51.100.100",
      body: JSON.stringify({ username: "admin", password: PASSWORD }),
    });
    assert.equal(previous.status, 401);
  });

  test("refuses to store the hash when the Blob store is public", async () => {
    delete process.env.PASSWORD_STORE_FILE;
    process.env.BLOB_READ_WRITE_TOKEN = "test-token-not-a-real-secret";
    process.env.BLOB_ACCESS = "public";
    const blob = memoryBlob();
    setBlobClientForTests(blob);
    const signedIn = await call(login, {
      ip: "198.51.100.104",
      body: JSON.stringify({ username: "admin", password: PASSWORD }),
    });
    assert.equal(signedIn.status, 500);
    const puts = blob.calls.filter((entry) => entry.op === "put");
    assert.equal(puts.length, 0);
  });

  test("does not fall back to the env hash when the blob cannot be read or written", async () => {
    delete process.env.PASSWORD_STORE_FILE;
    process.env.BLOB_STORE_ID = "store_test";
    const logs = [];
    const original = console.error;
    console.error = (...args) => logs.push(args.join(" "));
    try {
      setBlobClientForTests({
        async get() {
          throw new Error(`down ${PASSWORD}`);
        },
        async put() {
          throw new Error(`down ${NEXT_PASSWORD}`);
        },
      });
      const unavailable = await call(login, {
        ip: "198.51.100.101",
        body: JSON.stringify({ username: "admin", password: PASSWORD }),
      });
      assert.equal(unavailable.status, 500);
      assert.deepEqual(unavailable.payload, { error: "Sign-in is unavailable." });
      assert.equal(unavailable.raw.includes(PASSWORD), false);

      setBlobClientForTests({
        async get() {
          return null;
        },
        async put() {
          throw new Error("public store rejected");
        },
      });
      const signedIn = await call(login, {
        ip: "198.51.100.102",
        body: JSON.stringify({ username: "admin", password: PASSWORD }),
      });
      assert.equal(signedIn.status, 200);
      const changed = await call(changePassword, {
        ip: "198.51.100.102",
        headers: { cookie: cookieFrom(signedIn) },
        body: JSON.stringify({
          currentPassword: PASSWORD,
          newPassword: NEXT_PASSWORD,
          confirmPassword: NEXT_PASSWORD,
        }),
      });
      assert.equal(changed.status, 503);
      assert.equal(changed.payload.error, STORE_FAILED);
      assert.equal(changed.headers["set-cookie"], undefined);
      assert.equal(changed.raw.includes(NEXT_PASSWORD), false);
      const unchanged = await call(login, {
        ip: "198.51.100.103",
        body: JSON.stringify({ username: "admin", password: PASSWORD }),
      });
      assert.equal(unchanged.status, 200);
      assert.equal(logs.some((line) => line.includes(PASSWORD) || line.includes(NEXT_PASSWORD)), false);
    } finally {
      console.error = original;
    }
  });
});
