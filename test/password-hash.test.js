import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { beforeEach, describe, test } from "node:test";
import passwordHash, { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../api/password-hash.js";
import { verifyPassword } from "../lib/password.js";
import {
  MAX_LOGIN_ATTEMPTS,
  hashAllowed,
  loginAllowed,
  recordLoginFailure,
  resetHashAttempts,
  resetLoginAttempts,
} from "../lib/rate-limit.js";

const PASSWORD = "correct horse battery staple";
const USERNAME = "pm-user-not-stored";

function call({ method = "POST", headers = {}, body = "", parsed, ip = "198.51.100.40" } = {}) {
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
  return passwordHash(stream, res).then(() => ({
    status: res.statusCode,
    headers: res.headers,
    payload: res.payload ? JSON.parse(res.payload) : null,
    raw: res.payload,
  }));
}

describe("password hash page", { concurrency: false }, () => {
  beforeEach(() => {
    resetLoginAttempts();
    resetHashAttempts();
  });

  test("page is routed, unlisted, and marked noindex", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    const shell = readFileSync("src/Shell.jsx", "utf8");
    const home = readFileSync("src/Home.jsx", "utf8");
    const page = readFileSync("src/PasswordHash.jsx", "utf8");
    const devApi = readFileSync("lib/dev-api.js", "utf8");
    const meta = readFileSync("src/useSession.js", "utf8");

    assert.match(app, /path === "\/password-hash"/);
    assert.equal(shell.includes("password-hash"), false);
    assert.equal(home.includes("password-hash"), false);
    assert.match(devApi, /\/api\/password-hash/);
    assert.match(page, /autoComplete="username"/);
    assert.match(page, /autoComplete="new-password"/);
    assert.match(page, /Generate hash/);
    assert.match(page, /id="password-hash-output"/);
    assert.match(page, /readOnly/);
    assert.match(page, /form\.password\.value = ""/);
    assert.match(page, /usePageMeta\(/);
    assert.match(meta, /noindex/);
    assert.equal(page.includes("ADMIN_PASSWORD_HASH"), false);
    assert.equal(page.includes("lib/password"), false);
  });

  test("returns only a hash that verifies, without the password or a session", async () => {
    const logs = [];
    const original = console.error;
    console.error = (...args) => logs.push(args.join(" "));
    try {
      const first = await call({
        ip: "198.51.100.41",
        parsed: { username: USERNAME, password: PASSWORD },
      });
      const second = await call({
        ip: "198.51.100.41",
        body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
      });

      assert.equal(first.status, 200);
      assert.deepEqual(Object.keys(first.payload), ["hash"]);
      assert.match(first.payload.hash, /^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
      assert.equal(await verifyPassword(PASSWORD, first.payload.hash), true);
      assert.equal(first.raw.includes(PASSWORD), false);
      assert.equal(first.raw.includes(USERNAME), false);
      assert.equal(first.headers["cache-control"], "no-store");
      assert.equal(first.headers["set-cookie"], undefined);
      assert.notEqual(first.payload.hash, second.payload.hash);
      assert.equal(await verifyPassword(PASSWORD, second.payload.hash), true);
      assert.equal(logs.some((line) => line.includes(PASSWORD) || line.includes(USERNAME)), false);
    } finally {
      console.error = original;
    }
  });

  test("does not need the admin login configuration", async () => {
    const previousHash = process.env.ADMIN_PASSWORD_HASH;
    const previousSecret = process.env.SESSION_SECRET;
    delete process.env.ADMIN_PASSWORD_HASH;
    delete process.env.SESSION_SECRET;
    try {
      const response = await call({
        ip: "198.51.100.42",
        body: JSON.stringify({ password: PASSWORD }),
      });
      assert.equal(response.status, 200);
      assert.equal(await verifyPassword(PASSWORD, response.payload.hash), true);
      assert.equal(response.raw.includes("ADMIN_"), false);
    } finally {
      if (previousHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
      else process.env.ADMIN_PASSWORD_HASH = previousHash;
      if (previousSecret === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = previousSecret;
    }
  });

  test("rejects short, long, and non-string passwords without echoing them", async () => {
    const logs = [];
    const original = console.error;
    console.error = (...args) => logs.push(args.join(" "));
    const secret = "visible-secret-password";
    try {
      const short = await call({
        ip: "198.51.100.43",
        body: JSON.stringify({ password: "a".repeat(MIN_PASSWORD_LENGTH - 1) }),
      });
      const empty = await call({
        ip: "198.51.100.44",
        parsed: { password: "" },
      });
      const number = await call({
        ip: "198.51.100.45",
        parsed: { password: 123456789012 },
      });
      const longPassword = "b".repeat(MAX_PASSWORD_LENGTH + 1);
      const long = await call({
        ip: "198.51.100.46",
        body: JSON.stringify({ password: longPassword }),
      });
      const broken = await call({
        ip: "198.51.100.47",
        body: `{"password":"${secret}"`,
      });
      const atMin = await call({
        ip: "198.51.100.48",
        body: JSON.stringify({ password: "c".repeat(MIN_PASSWORD_LENGTH) }),
      });
      const atMax = await call({
        ip: "198.51.100.49",
        body: JSON.stringify({ password: "d".repeat(MAX_PASSWORD_LENGTH) }),
      });

      assert.equal(short.status, 400);
      assert.equal(empty.status, 400);
      assert.equal(number.status, 400);
      assert.equal(long.status, 400);
      assert.equal(broken.status, 400);
      assert.equal(short.payload.hash, undefined);
      assert.equal(long.raw.includes(longPassword), false);
      assert.equal(broken.raw.includes(secret), false);
      assert.equal(logs.some((line) => line.includes(secret) || line.includes(longPassword)), false);
      assert.equal(atMin.status, 200);
      assert.equal(await verifyPassword("c".repeat(MIN_PASSWORD_LENGTH), atMin.payload.hash), true);
      assert.equal(atMax.status, 200);
      assert.equal(await verifyPassword("d".repeat(MAX_PASSWORD_LENGTH), atMax.payload.hash), true);
    } finally {
      console.error = original;
    }
  });

  test("rate-limits hashing per IP without locking login", async () => {
    const ip = "198.51.100.50";
    for (let attempt = 0; attempt < MAX_LOGIN_ATTEMPTS; attempt += 1) {
      const failed = await call({
        ip,
        body: JSON.stringify({ password: "too-short" }),
      });
      assert.equal(failed.status, 400);
    }
    const limited = await call({
      ip,
      body: JSON.stringify({ password: PASSWORD }),
    });
    assert.equal(limited.status, 429);
    assert.deepEqual(limited.payload, { error: "Too many attempts. Try again later." });
    assert.equal(limited.headers["cache-control"], "no-store");
    assert.match(limited.headers["retry-after"], /^[1-9][0-9]*$/);
    assert.equal(limited.raw.includes(PASSWORD), false);
    assert.equal(limited.payload.hash, undefined);
    assert.equal(loginAllowed(ip), true);
    assert.equal(hashAllowed(ip), false);

    const loginIp = "198.51.100.51";
    for (let attempt = 0; attempt < MAX_LOGIN_ATTEMPTS; attempt += 1) {
      recordLoginFailure(loginIp);
    }
    assert.equal(loginAllowed(loginIp), false);
    const hashed = await call({
      ip: loginIp,
      body: JSON.stringify({ password: PASSWORD }),
    });
    assert.equal(hashed.status, 200);
    assert.equal(await verifyPassword(PASSWORD, hashed.payload.hash), true);
  });

  test("rejects the wrong method and a foreign origin", async () => {
    const method = await call({ method: "GET", ip: "198.51.100.52" });
    assert.equal(method.status, 405);
    assert.equal(method.headers.allow, "POST");
    assert.equal(method.headers["cache-control"], "no-store");

    const forbidden = await call({
      ip: "198.51.100.53",
      headers: { origin: "https://evil.example", host: "theshopnotes.com" },
      body: JSON.stringify({ password: PASSWORD }),
    });
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.raw.includes(PASSWORD), false);
    assert.equal(hashAllowed("198.51.100.53"), true);
  });
});
