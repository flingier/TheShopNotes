export const AUTH_FAILURE = "Invalid username or password.";
export const RATE_LIMITED = "Too many attempts. Try again later.";
export const UNAVAILABLE = "Sign-in is unavailable.";

export function httpError(status, message, options = {}) {
  const error = new Error(message);
  error.status = status;
  error.expose = options.expose ?? status < 500;
  return error;
}

export function clientErrorMessage(error) {
  const status = Number.isInteger(error?.status) ? error.status : 500;
  if (status === 413) return "That request is too large.";
  if (error?.expose && error.message) return error.message;
  if (status < 500 && error?.message) return error.message;
  return "Something went wrong.";
}

export function sendError(res, error) {
  const status = Number.isInteger(error?.status) ? error.status : 500;
  if (status >= 500) {
    const message = error instanceof Error ? error.message : "unknown";
    console.error("API error:", message.replace(/postgres(?:ql)?:\/\/\S+/gi, "postgres://redacted"));
  }
  if (!res.headersSent) sendJson(res, status, { error: clientErrorMessage(error) });
}

export function header(req, name) {
  const value = req.headers?.[name.toLowerCase()] ?? req.headers?.[name];
  if (Array.isArray(value)) return value[0] ?? "";
  return typeof value === "string" ? value : "";
}

export function clientIp(req) {
  const real = header(req, "x-real-ip").trim();
  if (real) return real.slice(0, 128);
  const forwarded = header(req, "x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim().slice(0, 128) || "unknown";
  const remote = req.socket?.remoteAddress;
  return typeof remote === "string" && remote ? remote : "unknown";
}

// Browsers send Origin on POST. Missing Origin is allowed for non-browser clients.
export function isSameOrigin(req) {
  const origin = header(req, "origin");
  if (!origin) return true;
  const host = header(req, "host");
  if (!host) return false;
  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  return url.host === host;
}

export function sendJson(res, status, body, extraHeaders = {}) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  };
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

function tooLarge() {
  const error = new Error("Body too large");
  error.status = 413;
  return error;
}

function invalidJson() {
  const error = new Error("Invalid JSON");
  error.status = 400;
  return error;
}

function parseText(text, limit) {
  if (text.length > limit) throw tooLarge();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw invalidJson();
    }
    return parsed;
  } catch (error) {
    if (error.status) throw error;
    throw invalidJson();
  }
}

// Vercel parses application/json onto req.body. Local Node leaves a stream.
export async function readJsonBody(req, limit = 4096) {
  if ("body" in req) {
    try {
      const body = req.body;
      if (body == null) return {};
      if (Buffer.isBuffer(body)) return parseText(body.toString("utf8"), limit);
      if (typeof body === "string") return parseText(body, limit);
      if (typeof body === "object" && !Array.isArray(body)) return body;
      throw invalidJson();
    } catch (error) {
      if (error.status) throw error;
      throw invalidJson();
    }
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > limit) throw tooLarge();
    chunks.push(buf);
  }
  return parseText(Buffer.concat(chunks).toString("utf8"), limit);
}
