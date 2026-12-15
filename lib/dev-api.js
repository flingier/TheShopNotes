import changePassword from "../api/change-password.js";
import login from "../api/login.js";
import logout from "../api/logout.js";
import passwordHash from "../api/password-hash.js";
import session from "../api/session.js";
import { sendJson, UNAVAILABLE } from "./http.js";

const routes = {
  "/api/login": login,
  "/api/logout": logout,
  "/api/session": session,
  "/api/password-hash": passwordHash,
  "/api/change-password": changePassword,
};

export function attachDevApi(middlewares) {
  middlewares.use(async (req, res, next) => {
    const path = (req.url || "").split("?")[0];
    const handler = routes[path];
    if (!handler) {
      next();
      return;
    }
    try {
      await handler(req, res);
    } catch (error) {
      console.error("API error:", error instanceof Error ? error.message : "unknown");
      if (!res.headersSent) sendJson(res, 500, { error: UNAVAILABLE });
    }
  });
}
