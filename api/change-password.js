import { safeEqual } from "../lib/compare.js";
import { AuthConfigError, getEffectiveAuthConfig } from "../lib/config.js";
import {
  RATE_LIMITED,
  clientIp,
  isSameOrigin,
  readJsonBody,
  sendJson,
} from "../lib/http.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import {
  PasswordStoreError,
  STORE_FAILED,
  STORE_UNCONFIGURED,
  writePasswordOverride,
} from "../lib/password-store.js";
import {
  clearPasswordChangeFailures,
  passwordChangeAllowed,
  passwordChangeRetryAfterSeconds,
  recordPasswordChangeFailure,
} from "../lib/rate-limit.js";
import { createSessionCookie, createSessionToken, readRequestSession } from "../lib/session.js";

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 256;
export const CURRENT_WRONG = "Current password is incorrect.";
export const MISMATCH = "New password and confirmation do not match.";
export const TOO_SHORT = "Use at least 8 characters.";
export const TOO_LONG = "Use at most 256 characters.";
export const SESSION_REQUIRED = "Sign in again to change the password.";
const BAD_REQUEST = "Could not read that request.";

function rateLimited(res, ip) {
  return sendJson(res, 429, { error: RATE_LIMITED }, {
    "Retry-After": String(passwordChangeRetryAfterSeconds(ip)),
  });
}

export default async function changePassword(req, res) {
  try {
    if (req.method !== "POST") {
      return sendJson(res, 405, { error: "Method not allowed." }, { Allow: "POST" });
    }
    if (!isSameOrigin(req)) {
      return sendJson(res, 403, { error: "Forbidden." });
    }

    const user = await readRequestSession(req);
    if (!user) return sendJson(res, 401, { error: SESSION_REQUIRED });

    const ip = clientIp(req);
    if (!passwordChangeAllowed(ip)) return rateLimited(res, ip);

    let body;
    try {
      body = await readJsonBody(req, 8192);
    } catch {
      recordPasswordChangeFailure(ip);
      return sendJson(res, 400, { error: BAD_REQUEST });
    }

    const current = body.currentPassword;
    const next = body.newPassword;
    const confirm = body.confirmPassword;
    if (typeof current !== "string" || typeof next !== "string" || typeof confirm !== "string") {
      recordPasswordChangeFailure(ip);
      return sendJson(res, 400, { error: BAD_REQUEST });
    }
    if (next.length < MIN_PASSWORD_LENGTH) return sendJson(res, 400, { error: TOO_SHORT });
    if (next.length > MAX_PASSWORD_LENGTH || confirm.length > MAX_PASSWORD_LENGTH) {
      return sendJson(res, 400, { error: TOO_LONG });
    }
    if (!safeEqual(next, confirm)) return sendJson(res, 400, { error: MISMATCH });

    let config;
    try {
      config = await getEffectiveAuthConfig();
    } catch (error) {
      if (error instanceof AuthConfigError || error instanceof PasswordStoreError) {
        console.error("Password change could not read the current hash:", error.name);
        return sendJson(res, 503, { error: STORE_FAILED });
      }
      throw error;
    }

    const currentOk = await verifyPassword(current, config.passwordHash);
    if (!currentOk || !safeEqual(user.username, config.username)) {
      recordPasswordChangeFailure(ip);
      return sendJson(res, 401, { error: CURRENT_WRONG });
    }

    const newHash = await hashPassword(next);
    try {
      await writePasswordOverride(newHash);
    } catch (error) {
      if (
        error instanceof PasswordStoreError &&
        (error.code === "unconfigured" || error.code === "public")
      ) {
        return sendJson(res, 503, { error: error.message });
      }
      console.error(
        "Password change could not be stored:",
        error instanceof PasswordStoreError ? error.code : "Error",
      );
      return sendJson(res, 503, { error: STORE_FAILED });
    }

    clearPasswordChangeFailures(ip);
    const token = createSessionToken(config.username, config.sessionSecret, newHash);
    return sendJson(res, 200, { ok: true }, { "Set-Cookie": createSessionCookie(token, req) });
  } catch (error) {
    console.error("Password change failed:", error instanceof Error ? error.name : "Error");
    if (!res.headersSent) return sendJson(res, 503, { error: STORE_FAILED });
  }
}
