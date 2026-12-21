import { handleUpload } from "@vercel/blob/client";
import { getAuthConfig } from "./config.js";
import {
  MAX_OUTPUT_BYTES,
  MAX_UPLOAD_BYTES,
  blobAccess,
  blobConfigured,
  writeLocalStream,
} from "./blobs.js";
import { requireAdmin, requireWorker } from "./guard.js";
import { header, httpError, isSameOrigin, readJsonBody, sendError, sendJson } from "./http.js";
import {
  buildPathname,
  imageContentTypes,
  isProjectId,
  normalizeImageType,
  normalizeVideoType,
  videoContentTypes,
} from "./paths.js";
import { introOutputPath } from "./intro.js";
import { renderOutputPath } from "./projects.js";
import { getStore } from "./store.js";
import { readPayload, signPayload } from "./signed.js";
import { requestQuery } from "./query.js";

const UPLOAD_TTL_MS = 15 * 60 * 1000;

function bearer(req) {
  const match = /^Bearer\s+(\S+)$/.exec(header(req, "authorization") || "");
  return match ? match[1] : "";
}

export async function handleUploadRoute(req, res) {
  try {
    const method = req.method || "GET";
    if (method === "GET" || method === "HEAD") {
      await requireAdmin(req);
      if (blobConfigured()) return sendJson(res, 200, { mode: "blob", access: blobAccess() });
      return sendJson(res, 200, { mode: "local" });
    }
    if (method !== "POST") {
      return sendJson(res, 405, { error: "Method not allowed." }, { Allow: "GET, POST" });
    }
    const body = await readJsonBody(req, 64_000);
    if (body.type === "blob.generate-client-token" || body.type === "blob.upload-completed") {
      return blobToken(req, res, body);
    }
    await requireAdmin(req, { write: true });
    if (process.env.VERCEL || blobConfigured()) {
      throw httpError(500, "Blob storage is not configured.", { expose: true });
    }
    if (!isProjectId(body.projectId) || !["intro", "ending", "step", "cover"].includes(body.role)) {
      throw httpError(400, "That upload path is not valid.");
    }
    const contentType =
      body.role === "cover"
        ? normalizeImageType(body.contentType, body.filename)
        : normalizeVideoType(body.contentType, body.filename);
    if (!contentType) {
      throw httpError(
        400,
        body.role === "cover" ? "Upload a jpeg, png, webp, or gif image." : "Upload an mp4, webm, mov, or mkv video.",
      );
    }
    const size = Number(body.size);
    if (!Number.isFinite(size) || size <= 0 || size > MAX_UPLOAD_BYTES) {
      throw httpError(413, "That video is too large.");
    }
    const pathname = buildPathname(body.projectId, body.role, body.filename);
    const token = signPayload(
      {
        typ: "upload",
        pathname,
        contentType,
        exp: Date.now() + UPLOAD_TTL_MS,
        maxBytes: MAX_UPLOAD_BYTES,
      },
      getAuthConfig().sessionSecret,
    );
    return sendJson(res, 200, {
      uploadUrl: "/api/local-upload",
      token,
      pathname,
      contentType,
    });
  } catch (error) {
    return sendError(res, error);
  }
}

async function blobToken(req, res, body) {
  if (body.type === "blob.generate-client-token") await requireAdmin(req, { write: true });
  if (!blobConfigured()) throw httpError(500, "Blob storage is not configured.", { expose: true });
  const result = await handleUpload({
    body,
    request: req,
    onBeforeGenerateToken: async (pathname, clientPayload) => {
      const payload = parseClientPayload(clientPayload);
      const prefix = `projects/${payload.projectId}/${payload.role}/`;
      if (typeof pathname !== "string" || !pathname.startsWith(prefix) || pathname.includes("..")) {
        throw httpError(400, "That upload path is not valid.");
      }
      return {
        allowedContentTypes: payload.role === "cover" ? imageContentTypes() : videoContentTypes(),
        maximumSizeInBytes: MAX_UPLOAD_BYTES,
        addRandomSuffix: true,
        tokenPayload: clientPayload,
      };
    },
  });
  return sendJson(res, 200, result);
}

function parseClientPayload(raw) {
  let payload;
  try {
    payload = JSON.parse(raw || "");
  } catch {
    throw httpError(400, "That upload path is not valid.");
  }
  if (!payload || !isProjectId(payload.projectId) || !["intro", "ending", "step", "cover"].includes(payload.role)) {
    throw httpError(400, "That upload path is not valid.");
  }
  return payload;
}

export async function handleLocalUpload(req, res) {
  try {
    if (process.env.VERCEL) throw httpError(400, "Upload videos directly to Blob.");
    if (req.method !== "PUT") {
      return sendJson(res, 405, { error: "Method not allowed." }, { Allow: "PUT" });
    }
    if (!isSameOrigin(req)) throw httpError(403, "Forbidden.");
    const payload = readPayload(bearer(req), getAuthConfig().sessionSecret);
    if (!payload || payload.typ !== "upload" || typeof payload.pathname !== "string" || payload.exp < Date.now()) {
      throw httpError(401, "That upload link expired.");
    }
    const declared = Number(header(req, "content-length"));
    const maxBytes = Number(payload.maxBytes) || MAX_UPLOAD_BYTES;
    if (Number.isFinite(declared) && declared > maxBytes) throw httpError(413, "That video is too large.");
    const saved = await writeLocalStream(payload.pathname, req, maxBytes);
    return sendJson(res, 200, {
      pathname: saved.pathname,
      size: saved.size,
      contentType: payload.contentType,
    });
  } catch (error) {
    return sendError(res, error);
  }
}

export async function handleWorkerOutput(req, res) {
  try {
    if (process.env.VERCEL || blobConfigured()) {
      throw httpError(400, "Upload the render directly to Blob.");
    }
    if (req.method !== "PUT") {
      return sendJson(res, 405, { error: "Method not allowed." }, { Allow: "PUT" });
    }
    requireWorker(req);
    const projectId = requestQuery(req, "projectId");
    const jobId = requestQuery(req, "jobId");
    if (!isProjectId(projectId) || !isProjectId(jobId)) throw httpError(400, "That job is not valid.");
    const doc = await getStore().get(projectId);
    const role = requestQuery(req, "role") === "intro" ? "intro" : "render";
    if (role === "intro") {
      if (!doc?.introJob || doc.introJob.status !== "rendering" || doc.introJob.jobId !== jobId) {
        throw httpError(409, "That intro is not in progress.");
      }
    } else {
      const finalRun = doc?.render?.status === "rendering" && doc.render.renderJobId === jobId;
      const previewRun = doc?.previewRender?.status === "rendering" && doc.previewRender.jobId === jobId;
      if (!finalRun && !previewRun) throw httpError(409, "That render is not in progress.");
    }
    const declared = Number(header(req, "content-length"));
    if (Number.isFinite(declared) && declared > MAX_OUTPUT_BYTES) {
      throw httpError(413, "That video is too large.");
    }
    const pathname = role === "intro" ? introOutputPath(projectId, jobId) : renderOutputPath(projectId, jobId);
    const saved = await writeLocalStream(pathname, req, MAX_OUTPUT_BYTES);
    return sendJson(res, 200, { pathname: saved.pathname, size: saved.size });
  } catch (error) {
    return sendError(res, error);
  }
}
