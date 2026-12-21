import { createReadStream } from "node:fs";
import { blobConfigured, localBlobStat, readUrl, resolveLocalBlob } from "./blobs.js";
import { requireWorker } from "./guard.js";
import { header, sendError, sendJson } from "./http.js";
import { benchPreviewPathname, benchVisible, findAsset } from "./projects.js";
import { readRequestSession } from "./session.js";
import { requestQuery } from "./query.js";

function mediaHeaders(type, size, extra = {}) {
  return {
    "Content-Type": type,
    "Content-Length": size,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    ...extra,
  };
}

function parseRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(value || "").trim());
  if (!match || size <= 0) return null;
  const [, startRaw, endRaw] = match;
  if (!startRaw && !endRaw) return null;
  if (!startRaw) {
    const suffix = Number(endRaw);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(startRaw);
  const end = endRaw ? Number(endRaw) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= size || end < start) {
    return null;
  }
  return { start, end: Math.min(end, size - 1) };
}

function streamFile(req, res, file, type, size) {
  const range = header(req, "range");
  if (!range) {
    res.writeHead(200, mediaHeaders(type, size));
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    createReadStream(file).pipe(res);
    return;
  }
  const parsed = parseRange(range, size);
  if (!parsed) {
    res.writeHead(416, { "Content-Range": `bytes */${size}` });
    res.end();
    return;
  }
  const length = parsed.end - parsed.start + 1;
  res.writeHead(
    206,
    mediaHeaders(type, length, { "Content-Range": `bytes ${parsed.start}-${parsed.end}/${size}` }),
  );
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(file, { start: parsed.start, end: parsed.end }).pipe(res);
}

export async function handleMedia(req, res) {
  try {
    if (req.method !== "GET" && req.method !== "HEAD") {
      return sendJson(res, 405, { error: "Method not allowed." }, { Allow: "GET" });
    }
    const found = await findAsset(requestQuery(req, "pathname"));
    if (!found) return sendJson(res, 404, { error: "That file was not found." });
    if (header(req, "authorization")) requireWorker(req);
    else if (!(await readRequestSession(req))) {
      const publicCover = found.role === "cover" && benchVisible(found.doc);
      const publicPreview = found.role === "preview" && benchPreviewPathname(found.doc) === found.asset.pathname;
      if (!publicCover && !publicPreview) {
        return sendJson(res, 404, { error: "That file was not found." });
      }
    }
    const type = found.asset.contentType || "video/mp4";
    if (blobConfigured()) {
      const url = await readUrl(found.asset.pathname);
      if (!url) return sendJson(res, 404, { error: "That video was not found." });
      res.writeHead(302, { Location: url, "Cache-Control": "private, no-store" });
      res.end();
      return;
    }
    const info = await localBlobStat(found.asset.pathname);
    if (!info) return sendJson(res, 404, { error: "That video was not found." });
    streamFile(req, res, resolveLocalBlob(found.asset.pathname), type, info.size);
  } catch (error) {
    return sendError(res, error);
  }
}
