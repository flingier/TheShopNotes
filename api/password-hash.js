import { RATE_LIMITED, clientIp, isSameOrigin, readJsonBody, sendJson } from "../lib/http.js";
import { hashPassword } from "../lib/password.js";
import { hashAllowed, hashRetryAfterSeconds, recordHashAttempt } from "../lib/rate-limit.js";

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 256;

const TOO_SHORT = "Use at least 12 characters.";
const TOO_LONG = "Use at most 256 characters.";

function send(res, status, body, extraHeaders = {}) {
  return sendJson(res, status, body, { "Cache-Control": "no-store", ...extraHeaders });
}

function rateLimited(res, ip) {
  return send(res, 429, { error: RATE_LIMITED }, {
    "Retry-After": String(hashRetryAfterSeconds(ip)),
  });
}

export default async function passwordHash(req, res) {
  try {
    if (req.method !== "POST") {
      return send(res, 405, { error: "Method not allowed." }, { Allow: "POST" });
    }
    if (!isSameOrigin(req)) {
      return send(res, 403, { error: "Forbidden." });
    }

    const ip = clientIp(req);
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      if (!hashAllowed(ip)) return rateLimited(res, ip);
      recordHashAttempt(ip);
      return send(res, 400, { error: TOO_SHORT });
    }

    if (!hashAllowed(ip)) return rateLimited(res, ip);
    recordHashAttempt(ip);

    // Username is accepted on the form so a password manager can fill it. It is never read.
    const password = typeof body.password === "string" ? body.password : "";
    if (password.length < MIN_PASSWORD_LENGTH) return send(res, 400, { error: TOO_SHORT });
    if (password.length > MAX_PASSWORD_LENGTH) return send(res, 400, { error: TOO_LONG });

    const hash = await hashPassword(password);
    return send(res, 200, { hash });
  } catch (error) {
    console.error("Password hash failed:", error instanceof Error ? error.message : "unknown");
    if (!res.headersSent) return send(res, 500, { error: "Could not generate a hash." });
  }
}
