import { sendJson } from "../lib/http.js";
import { passwordStoreConfigured } from "../lib/password-store.js";
import { readRequestSession } from "../lib/session.js";

export default async function session(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return sendJson(res, 405, { error: "Method not allowed." }, { Allow: "GET" });
  }
  const user = await readRequestSession(req);
  // Logged-out visits are normal on the public site. 200 keeps that check out of the console.
  if (!user) return sendJson(res, 200, { authenticated: false });
  return sendJson(res, 200, {
    authenticated: true,
    username: user.username,
    passwordStore: passwordStoreConfigured() ? "ready" : "unconfigured",
  });
}
