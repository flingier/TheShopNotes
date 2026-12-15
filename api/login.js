import { randomBytes } from "node:crypto";
import { safeEqual } from "../lib/compare.js";
import { AuthConfigError, getEffectiveAuthConfig } from "../lib/config.js";
import { PasswordStoreError } from "../lib/password-store.js";
import {
  AUTH_FAILURE,
  RATE_LIMITED,
  UNAVAILABLE,
  clientIp,
  isSameOrigin,
  readJsonBody,
  sendJson,
} from "../lib/http.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import {
  clearLoginFailures,
  loginAllowed,
  loginRetryAfterSeconds,
  recordLoginFailure,
} from "../lib/rate-limit.js";
import { createSessionCookie, createSessionToken } from "../lib/session.js";

let decoyReady;

function readyDecoy() {
  if (!decoyReady) {
    decoyReady = hashPassword(randomBytes(32).toString("base64url")).catch((error) => {
      decoyReady = null;
      throw error;
    });
  }
  return decoyReady;
}

function rateLimited(res, ip) {
  return sendJson(res, 429, { error: RATE_LIMITED }, {
    "Retry-After": String(loginRetryAfterSeconds(ip)),
  });
}

export default async function login(req, res) {
  try {
    if (req.method !== "POST") {
      return sendJson(res, 405, { error: "Method not allowed." }, { Allow: "POST" });
    }
    if (!isSameOrigin(req)) {
      return sendJson(res, 403, { error: "Forbidden." });
    }

    const ip = clientIp(req);
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      if (!loginAllowed(ip)) return rateLimited(res, ip);
      recordLoginFailure(ip);
      return sendJson(res, 401, { error: AUTH_FAILURE });
    }

    if (!loginAllowed(ip)) return rateLimited(res, ip);

    let config;
    try {
      config = await getEffectiveAuthConfig();
    } catch (error) {
      if (error instanceof AuthConfigError || error instanceof PasswordStoreError) {
        console.error("Auth is not configured:", error.name);
        return sendJson(res, 500, { error: UNAVAILABLE });
      }
      throw error;
    }

    const username = typeof body.username === "string" ? body.username.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const fieldsOk =
      username.length > 0 &&
      username.length <= 64 &&
      password.length > 0 &&
      password.length <= 256;

    // Await the decoy before choosing a hash so both outcomes pay for scrypt.
    const decoy = await readyDecoy();
    const usernameOk = fieldsOk && safeEqual(username, config.username);
    const passwordOk = await verifyPassword(
      fieldsOk ? password : "invalid-login",
      usernameOk ? config.passwordHash : decoy,
    );

    if (!fieldsOk || !usernameOk || !passwordOk) {
      recordLoginFailure(ip);
      return sendJson(res, 401, { error: AUTH_FAILURE });
    }

    clearLoginFailures(ip);
    const token = createSessionToken(
      config.username,
      config.sessionSecret,
      config.passwordHash,
    );
    return sendJson(
      res,
      200,
      { ok: true, username: config.username },
      { "Set-Cookie": createSessionCookie(token, req) },
    );
  } catch (error) {
    console.error("Login failed:", error instanceof Error ? error.message : "unknown");
    if (!res.headersSent) return sendJson(res, 500, { error: UNAVAILABLE });
  }
}
