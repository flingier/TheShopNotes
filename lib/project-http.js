import { readRequestSession } from "./session.js";
import { requireAdmin } from "./guard.js";
import { httpError, readJsonBody, sendError, sendJson } from "./http.js";
import {
  addStep,
  createProject,
  deleteProject,
  deleteStep,
  getProject,
  listBench,
  listProjects,
  queueIntro,
  queuePreviewPublish,
  queuePreviewRender,
  queuePublish,
  queueRender,
  reorderSteps,
  setCover,
  setEdgeVideo,
  updateProject,
  updateStep,
} from "./projects.js";

const JSON_LIMIT = 64_000;

function allow(res, status, methods) {
  return sendJson(res, status, { error: "Method not allowed." }, { Allow: methods });
}

export async function handleProjects(req, res, parts = []) {
  try {
    const method = req.method || "GET";
    if (parts.length === 0) {
      if (method === "GET" || method === "HEAD") {
        const projects = await listProjects({ admin: Boolean(await readRequestSession(req)) });
        return sendJson(res, 200, { projects });
      }
      if (method !== "POST") return allow(res, 405, "GET, POST");
      await requireAdmin(req, { write: true });
      const project = await createProject(await readJsonBody(req, JSON_LIMIT));
      return sendJson(res, 201, { project });
    }

    const id = decodeURIComponent(parts[0]);
    if (parts.length === 1) {
      if (method === "GET" || method === "HEAD") {
        const project = await getProject(id, { admin: Boolean(await readRequestSession(req)) });
        return sendJson(res, 200, { project });
      }
      await requireAdmin(req, { write: true });
      if (method === "DELETE") return sendJson(res, 200, await deleteProject(id));
      if (method !== "PATCH") return allow(res, 405, "GET, PATCH, DELETE");
      const body = await readJsonBody(req, JSON_LIMIT);
      let project = await updateProject(id, body);
      if ("intro" in body) project = await setEdgeVideo(id, "intro", body.intro);
      if ("ending" in body) project = await setEdgeVideo(id, "ending", body.ending);
      if ("cover" in body) project = await setCover(id, body.cover);
      return sendJson(res, 200, { project });
    }

    await requireAdmin(req, { write: true });
    const action = parts[1];
    if (action === "steps" && parts.length === 2 && method === "POST") {
      const project = await addStep(id, await readJsonBody(req, JSON_LIMIT));
      return sendJson(res, 201, { project });
    }
    if (action === "steps" && parts.length === 3) {
      const stepId = decodeURIComponent(parts[2]);
      if (method === "DELETE") return sendJson(res, 200, { project: await deleteStep(id, stepId) });
      if (method !== "PATCH") return allow(res, 405, "PATCH, DELETE");
      const project = await updateStep(id, stepId, await readJsonBody(req, JSON_LIMIT));
      return sendJson(res, 200, { project });
    }
    if (action === "reorder" && parts.length === 2 && method === "POST") {
      const body = await readJsonBody(req, JSON_LIMIT);
      return sendJson(res, 200, { project: await reorderSteps(id, body.ids) });
    }
    if (action === "intro" && parts.length === 2 && method === "POST") {
      return sendJson(res, 200, { project: await queueIntro(id) });
    }
    if (action === "render" && parts.length === 2 && method === "POST") {
      return sendJson(res, 200, { project: await queueRender(id) });
    }
    if (action === "preview-render" && parts.length === 2 && method === "POST") {
      return sendJson(res, 200, { project: await queuePreviewRender(id) });
    }
    if (action === "preview-publish" && parts.length === 2 && method === "POST") {
      return sendJson(res, 200, { project: await queuePreviewPublish(id) });
    }
    if (action === "publish" && parts.length === 2 && method === "POST") {
      return sendJson(res, 200, { project: await queuePublish(id) });
    }
    throw httpError(404, "That project is not available.");
  } catch (error) {
    return sendError(res, error);
  }
}

export async function handleBench(req, res) {
  try {
    if (req.method !== "GET" && req.method !== "HEAD") {
      return sendJson(res, 405, { error: "Method not allowed." }, { Allow: "GET" });
    }
    return sendJson(res, 200, { projects: await listBench() });
  } catch (error) {
    return sendError(res, error);
  }
}
