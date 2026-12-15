import { safeEqual } from "./compare.js";
import { header, httpError, isSameOrigin } from "./http.js";
import { readRequestSession } from "./session.js";

export async function requireAdmin(req, { write = false } = {}) {
  if (write && !isSameOrigin(req)) throw httpError(403, "Forbidden.");
  const session = await readRequestSession(req);
  if (!session) throw httpError(401, "Sign in required.");
  return session;
}

export function workerToken() {
  const token = (process.env.WORKER_TOKEN || "").trim();
  if (token.length < 32) {
    throw httpError(500, "The render worker is not configured.", { expose: true });
  }
  return token;
}

export function workerAuthorized(req) {
  const value = header(req, "authorization");
  const match = /^Bearer\s+(\S+)$/.exec(value || "");
  if (!match) return false;
  let token;
  try {
    token = workerToken();
  } catch {
    return false;
  }
  return safeEqual(match[1], token);
}

export function requireWorker(req) {
  workerToken();
  if (!workerAuthorized(req)) throw httpError(401, "Unauthorized.");
}
