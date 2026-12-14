import { isSameOrigin, sendJson } from "../lib/http.js";
import { clearSessionCookie } from "../lib/session.js";

export default async function logout(req, res) {
  if (req.method !== "POST") {
    return sendJson(res, 405, { error: "Method not allowed." }, { Allow: "POST" });
  }
  if (!isSameOrigin(req)) {
    return sendJson(res, 403, { error: "Forbidden." });
  }
  return sendJson(res, 200, { ok: true }, { "Set-Cookie": clearSessionCookie(req) });
}
