import { randomUUID } from "node:crypto";
import { httpError } from "./http.js";

export const PROJECT_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const PATH_RE =
  /^projects\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(intro|ending|step|render|cover)\/[A-Za-z0-9._-]{1,160}$/;

const VIDEO_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-matroska",
  "video/ogg",
  "video/x-m4v",
  "application/mp4",
]);

const EXT_TYPES = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  ogv: "video/ogg",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

export function isProjectId(value) {
  return typeof value === "string" && PROJECT_ID_RE.test(value);
}

export function cleanFilename(name) {
  const base = String(name || "video")
    .split(/[/\\]/)
    .pop()
    .trim();
  const cleaned = base
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+/, "")
    .replace(/^\.+/, "")
    .slice(0, 80);
  return cleaned || "video.mp4";
}

export function normalizeVideoType(type, filename) {
  const value = String(type || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (VIDEO_TYPES.has(value)) return value === "application/mp4" ? "video/mp4" : value;
  const ext = String(filename || "").toLowerCase().split(".").pop();
  return EXT_TYPES[ext] || null;
}

export function videoContentTypes() {
  return ["video/mp4", "video/webm", "video/quicktime", "video/x-matroska", "video/ogg", "video/x-m4v"];
}

export function imageContentTypes() {
  return ["image/jpeg", "image/png", "image/webp", "image/gif"];
}

export function normalizeImageType(type, filename) {
  const value = String(type || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (IMAGE_TYPES.has(value)) return value;
  const ext = String(filename || "").toLowerCase().split(".").pop();
  const mapped = EXT_TYPES[ext];
  return IMAGE_TYPES.has(mapped) ? mapped : null;
}

export function buildPathname(projectId, role, filename) {
  if (!isProjectId(projectId)) throw httpError(400, "That project was not found.");
  if (role !== "intro" && role !== "ending" && role !== "step" && role !== "render" && role !== "cover") {
    throw httpError(400, "That upload path is not valid.");
  }
  return `projects/${projectId}/${role}/${randomUUID()}-${cleanFilename(filename)}`;
}

export function assertPathname(pathname, projectId, role) {
  if (typeof pathname !== "string" || pathname.includes("..") || pathname.includes("\\")) {
    throw httpError(400, "That upload path is not valid.");
  }
  const match = PATH_RE.exec(pathname);
  if (!match || (projectId && match[1] !== projectId) || (role && match[2] !== role)) {
    throw httpError(400, "That upload path is not valid.");
  }
  return { projectId: match[1], role: match[2] };
}
