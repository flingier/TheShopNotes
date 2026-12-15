import bench from "../api/bench.js";
import changePassword from "../api/change-password.js";
import localUpload from "../api/local-upload.js";
import login from "../api/login.js";
import logout from "../api/logout.js";
import media from "../api/media.js";
import passwordHash from "../api/password-hash.js";
import projects from "../api/projects.js";
import projectPath from "../api/projects/[...path].js";
import session from "../api/session.js";
import upload from "../api/upload.js";
import worker from "../api/worker.js";
import workerOutput from "../api/worker-output.js";
import { sendError } from "./http.js";

const routes = {
  "/api/login": login,
  "/api/logout": logout,
  "/api/session": session,
  "/api/password-hash": passwordHash,
  "/api/change-password": changePassword,
  "/api/upload": upload,
  "/api/local-upload": localUpload,
  "/api/worker": worker,
  "/api/worker-output": workerOutput,
  "/api/media": media,
  "/api/bench": bench,
};

export function attachDevApi(middlewares) {
  middlewares.use(async (req, res, next) => {
    const path = (req.url || "").split("?")[0];
    const handler = routes[path];
    try {
      if (handler) {
        await handler(req, res);
        return;
      }
      if (path === "/api/projects") {
        await projects(req, res);
        return;
      }
      if (path.startsWith("/api/projects/")) {
        const parts = path.slice("/api/projects/".length).split("/").filter(Boolean);
        req.query = { ...(req.query || {}), path: parts };
        await projectPath(req, res);
        return;
      }
      next();
    } catch (error) {
      sendError(res, error);
    }
  });
}
