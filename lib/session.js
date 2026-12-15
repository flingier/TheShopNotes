import { createHash, createHmac } from "node:crypto";
import { safeEqual } from "./compare.js";
import { getEffectiveAuthConfig } from "./config.js";
import { header } from "./http.js";

export const COOKIE_NAME = "sn_session";
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SESSION_TTL_SECONDS = SESSION_TTL_MS / 1000;

export function passwordFingerprint(passwordHash) {
  return createHash("sha256").update(passwordHash).digest("base64url").slice(0, 22);
}

export function createSessionToken(username, sessionSecret, passwordHash, now = Date.now()) {
  const body = Buffer.from(
    JSON.stringify({
      u: username,
      exp: now + SESSION_TTL_MS,
      ph: passwordFingerprint(passwordHash),
    }),
  ).toString("base64url");
  const sig = createHmac("sha256", sessionSecret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function readSessionToken(token, sessionSecret, passwordHash, now = Date.now()) {
  if (typeof token !== "string" || token.length < 10 || token.length > 4096) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;

  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac("sha256", sessionSecret).update(body).digest("base64url");
  if (!safeEqual(sig, expected)) return null;

  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!payload || typeof payload.u !== "string" || typeof payload.exp !== "number") return null;
  if (!Number.isFinite(payload.exp) || payload.exp <= now) return null;
  if (payload.u.length > 64) return null;
  if (typeof payload.ph !== "string" || !safeEqual(payload.ph, passwordFingerprint(passwordHash))) {
    return null;
  }
  return { username: payload.u };
}

export function parseCookies(cookieHeader) {
  const cookies = Object.create(null);
  if (!cookieHeader) return cookies;
  for (const part of String(cookieHeader).split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
  }
  return cookies;
}

export function requestIsSecure(req) {
  const vercelEnv = process.env.VERCEL_ENV;
  if (vercelEnv === "production" || vercelEnv === "preview") return true;
  const proto = header(req, "x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim() === "https";
  return Boolean(req.socket?.encrypted);
}

function cookieParts(value, req, maxAge) {
  const parts = [
    `${COOKIE_NAME}=${value}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${maxAge}`,
  ];
  if (requestIsSecure(req)) parts.push("Secure");
  return parts.join("; ");
}

export function createSessionCookie(token, req) {
  return cookieParts(encodeURIComponent(token), req, SESSION_TTL_SECONDS);
}

export function clearSessionCookie(req) {
  return cookieParts("", req, 0);
}

export async function readRequestSession(req, now = Date.now()) {
  const cookies = parseCookies(header(req, "cookie"));
  if (!cookies[COOKIE_NAME]) return null;
  let config;
  try {
    config = await getEffectiveAuthConfig();
  } catch {
    return null;
  }
  const session = readSessionToken(
    cookies[COOKIE_NAME],
    config.sessionSecret,
    config.passwordHash,
    now,
  );
  if (!session || !safeEqual(session.username, config.username)) return null;
  return { username: config.username };
}
