import { randomUUID } from "node:crypto";
import { deleteStored, assertStored } from "./blobs.js";
import { staticCoverImage } from "./cover.js";
import { httpError } from "./http.js";
import { blankIntroJob, introCoverRef, introOutputPath } from "./intro.js";
import {
  FINAL_STEP_TITLE,
  ensureDocumentFinalStep,
  isFinalStep,
  pinFinalStep,
  finalStepDocument,
} from "./final-step.js";
import { assertPathname, cleanFilename, isProjectId, normalizeImageType, normalizeVideoType } from "./paths.js";
import { buildRenderPlan } from "./render-plan.js";
import { getStore } from "./store.js";

const MAX_TITLE = 120;
const MAX_DESCRIPTION = 4000;
const MAX_STEP_TITLE = 120;
const MAX_SUBTITLE = 500;
const MAX_STEPS = 40;
const MAX_LOG = 40_000;
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

function skip() {
  const error = new Error("skip");
  error.skip = true;
  throw error;
}

export function blankRender() {
  return {
    status: "idle",
    renderJobId: null,
    publishJobId: null,
    claimedAt: null,
    queuedAt: null,
    log: "",
    error: "",
    outputPathname: null,
    outputSize: null,
    youtubeVideoId: null,
    youtubeUrl: null,
    youtubeMock: false,
    stale: false,
    updatedAt: null,
  };
}

export function blankPreviewRender() {
  return {
    status: "idle",
    jobId: null,
    claimedAt: null,
    queuedAt: null,
    log: "",
    error: "",
    outputPathname: null,
    outputSize: null,
    stale: false,
    publishJobId: null,
    youtubeVideoId: null,
    youtubeUrl: null,
    youtubeMock: false,
    updatedAt: null,
  };
}

export const PREVIEW_PLAYLIST = "Preview";

function ensurePreviewRender(doc) {
  if (!doc.previewRender || typeof doc.previewRender !== "object") doc.previewRender = blankPreviewRender();
  return doc.previewRender;
}

function previewBusy(doc) {
  const status = doc.previewRender?.status;
  return status === "queued" || status === "rendering" || status === "publishing";
}

export function previewClaimKind(doc, now = Date.now()) {
  const job = doc?.previewRender;
  if (!job || typeof job !== "object") return null;
  const claimedAt = job.claimedAt ? Date.parse(job.claimedAt) : NaN;
  const stale = !Number.isFinite(claimedAt) || now - claimedAt >= staleAfterMs();
  if (job.status === "queued") return "preview";
  if (job.status === "rendering" && stale) return "preview";
  if (job.status === "publishing" && stale) return "preview-publish";
  return null;
}

function cleanLine(value, max, label, { required = false } = {}) {
  if (value == null) value = "";
  if (typeof value !== "string") throw httpError(400, `${label} must be text.`);
  const trimmed = value.trim();
  if (required && !trimmed) throw httpError(400, `${label} is required.`);
  if (trimmed.length > max) throw httpError(400, `${label} is too long.`);
  return trimmed;
}

export function projectStatus(doc) {
  const raw = typeof doc?.status === "string" ? doc.status : doc?.visibility;
  if (raw === "public" || raw === "preview" || raw === "private") return raw;
  return "private";
}

export function benchVisible(doc) {
  const status = projectStatus(doc);
  return status === "preview" || status === "public";
}

function cleanStatus(value) {
  if (value == null || value === "") return "private";
  const normalized = String(value).trim().toLowerCase();
  if (normalized === "private" || normalized === "preview" || normalized === "public") return normalized;
  throw httpError(400, "Status must be private, preview, or public.");
}

function readStatus(input) {
  if (input && "status" in input) return cleanStatus(input.status);
  if (input && "visibility" in input) return cleanStatus(input.visibility);
  return null;
}

function statusNeedsSave(doc) {
  return doc.status !== projectStatus(doc) || Object.prototype.hasOwnProperty.call(doc, "visibility");
}

function requireProjectId(id) {
  if (!isProjectId(id)) throw httpError(404, "That project is not available.");
  return id;
}

export function staleAfterMs() {
  const raw = Number(process.env.RENDER_STALE_MS);
  if (Number.isFinite(raw) && raw >= 1000) return raw;
  return 30 * 60 * 1000;
}

export function claimKind(doc, now = Date.now()) {
  const render = doc?.render;
  if (!render) return null;
  const claimedAt = render.claimedAt ? Date.parse(render.claimedAt) : NaN;
  const stale = !Number.isFinite(claimedAt) || now - claimedAt >= staleAfterMs();
  if (render.status === "queued") return "render";
  if (render.status === "rendering" && stale) return "render";
  if (render.status === "publishing" && stale) return "publish";
  return null;
}

function claimStamp(doc) {
  return doc.render?.queuedAt || doc.render?.updatedAt || doc.updatedAt || doc.createdAt || "";
}

function ensureIntroJob(doc) {
  if (!doc.introJob || typeof doc.introJob !== "object") doc.introJob = blankIntroJob();
  return doc.introJob;
}

function introBusy(doc) {
  const status = doc.introJob?.status;
  return status === "queued" || status === "rendering";
}

function assertIntroEditable(doc) {
  if (introBusy(doc)) throw httpError(409, "An intro video is already queued.");
}

function resetIntroJob(doc) {
  if (!doc.introJob || introBusy(doc)) return;
  doc.introJob.status = "idle";
  doc.introJob.error = "";
  doc.introJob.stale = false;
  doc.introJob.log = "";
  doc.introJob.updatedAt = new Date().toISOString();
}

function noteIntroInputs(doc) {
  const job = doc.introJob;
  if (!job) return;
  if (job.status === "rendering" || job.status === "done") {
    job.stale = true;
    job.updatedAt = new Date().toISOString();
  }
}

export function introClaimKind(doc, now = Date.now()) {
  const job = doc?.introJob;
  if (!job || typeof job !== "object") return null;
  const claimedAt = job.claimedAt ? Date.parse(job.claimedAt) : NaN;
  const stale = !Number.isFinite(claimedAt) || now - claimedAt >= staleAfterMs();
  if (job.status === "queued") return "intro";
  if (job.status === "rendering" && stale) return "intro";
  return null;
}

function notePreviewChange(doc) {
  const job = doc.previewRender;
  if (!job || typeof job !== "object") return;
  const now = new Date().toISOString();
  if (job.status === "queued" || job.status === "rendering") {
    job.status = "idle";
    job.jobId = randomUUID();
    job.claimedAt = null;
    job.log = "";
    job.error = "";
    job.updatedAt = now;
    return;
  }
  if (job.status === "done" || job.status === "failed" || job.status === "publishing" || job.status === "published") {
    job.stale = true;
    job.updatedAt = now;
  }
}

function noteSourceChange(doc) {
  notePreviewChange(doc);
  const status = doc.render.status;
  if (status === "queued" || status === "rendering") {
    doc.render.status = "idle";
    doc.render.renderJobId = randomUUID();
    doc.render.claimedAt = null;
    doc.render.log = "";
    doc.render.error = "";
    doc.render.updatedAt = new Date().toISOString();
    return;
  }
  if (status === "preview" || status === "failed" || status === "published" || status === "publishing") {
    doc.render.stale = true;
    doc.render.updatedAt = new Date().toISOString();
  }
}

function published(doc) {
  return Boolean(doc.render.youtubeVideoId) && !doc.render.youtubeMock;
}

export function toPublicSummary(doc) {
  return {
    id: doc.id,
    title: doc.title,
    description: doc.description,
    status: "public",
    stepCount: doc.steps.length,
    published: published(doc),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export function toAdminSummary(doc) {
  return {
    id: doc.id,
    title: doc.title,
    description: doc.description,
    status: projectStatus(doc),
    stepCount: doc.steps.length,
    renderStatus: doc.render.status,
    stale: doc.render.stale,
    youtubeUrl: doc.render.youtubeUrl,
    youtubeVideoId: doc.render.youtubeVideoId,
    youtubeMock: doc.render.youtubeMock,
    published: published(doc),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export function toPublicProject(doc) {
  return {
    id: doc.id,
    title: doc.title,
    description: doc.description,
    status: projectStatus(doc),
    steps: doc.steps.map((step) => ({
      id: step.id,
      title: step.title,
      subtitle: step.subtitle,
    })),
    youtubeVideoId: doc.render.youtubeMock ? null : doc.render.youtubeVideoId,
    youtubeUrl: doc.render.youtubeMock ? null : doc.render.youtubeUrl,
    published: published(doc),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export function toAdminProject(doc) {
  return {
    ...toPublicProject(doc),
    status: projectStatus(doc),
    cover: doc.cover || null,
    intro: doc.intro,
    ending: doc.ending,
    introJob: { ...blankIntroJob(), ...(doc.introJob && typeof doc.introJob === "object" ? doc.introJob : {}) },
    steps: doc.steps.map((step) => ({
      id: step.id,
      title: step.title,
      subtitle: step.subtitle,
      kind: step.kind || undefined,
      preview: step.preview === true,
      video: step.video,
    })),
    youtubeVideoId: doc.render.youtubeVideoId,
    youtubeUrl: doc.render.youtubeUrl,
    youtubeMock: doc.render.youtubeMock,
    render: {
      ...doc.render,
      hasPreview: Boolean(doc.render.outputPathname),
    },
    previewRender: {
      ...blankPreviewRender(),
      ...(doc.previewRender && typeof doc.previewRender === "object" ? doc.previewRender : {}),
    },
  };
}

function sortNewest(projects) {
  return [...projects].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

async function migrateAll() {
  const docs = await getStore().list();
  const healed = [];
  for (const doc of docs) {
    if (!statusNeedsSave(doc)) {
      healed.push(doc);
      continue;
    }
    const next = await getStore().update(doc.id, (current) => {
      current.status = projectStatus(current);
      delete current.visibility;
      return current;
    });
    healed.push(next || doc);
  }
  return healed;
}

export function benchPreviewPathname(doc) {
  if (projectStatus(doc) !== "preview") return null;
  const pathname = doc.previewRender?.outputPathname;
  return typeof pathname === "string" && pathname ? pathname : null;
}

export function toBenchCard(doc) {
  const status = projectStatus(doc);
  const visible = status !== "private";
  const image = visible ? staticCoverImage(doc.cover) : null;
  const previewVideoPathname = benchPreviewPathname(doc);
  return {
    id: doc.id,
    title: doc.title,
    description: doc.description,
    status,
    coverPathname: visible ? doc.cover?.pathname || null : null,
    ...(image ? { image } : {}),
    ...(previewVideoPathname ? { previewVideoPathname } : {}),
  };
}

export async function listProjects({ admin }) {
  const projects = sortNewest(await migrateAll());
  if (admin) return projects.map(toAdminSummary);
  return projects.filter((doc) => projectStatus(doc) === "public").map(toPublicSummary);
}

export async function listBench() {
  const projects = sortNewest(await migrateAll());
  return projects.filter((doc) => benchVisible(doc)).map(toBenchCard);
}

export async function getProject(id, { admin }) {
  requireProjectId(id);
  const loaded = await repairFinalStep(await getStore().get(id));
  if (!loaded) throw httpError(404, "That project is not available.");
  const doc = statusNeedsSave(loaded)
    ? (await getStore().update(id, (current) => {
        current.status = projectStatus(current);
        delete current.visibility;
        return current;
      })) || loaded
    : loaded;
  if (!admin && projectStatus(doc) !== "public") {
    throw httpError(404, "That project is not available.");
  }
  return admin ? toAdminProject(doc) : toPublicProject(doc);
}

export async function createProject(input) {
  const now = new Date().toISOString();
  const id = randomUUID();
  const doc = {
    id,
    title: cleanLine(input.title, MAX_TITLE, "Title", { required: true }),
    description: cleanLine(input.description, MAX_DESCRIPTION, "Description"),
    status: readStatus(input) || "private",
    cover: null,
    intro: null,
    ending: null,
    steps: [finalStepDocument(id)],
    introJob: blankIntroJob(),
    render: blankRender(),
    previewRender: blankPreviewRender(),
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  await getStore().insert(doc);
  return toAdminProject(doc);
}

async function repairFinalStep(doc) {
  if (!doc || ensureDocumentFinalStep(doc) === doc) return doc;
  return (
    (await getStore().update(doc.id, (current) => {
      pinFinalStep(current);
      return current;
    })) || doc
  );
}

async function mutate(id, mutator) {
  requireProjectId(id);
  const next = await getStore().update(id, (doc) => {
    pinFinalStep(doc);
    return mutator(doc);
  });
  if (!next) throw httpError(404, "That project is not available.");
  return next;
}

export async function updateProject(id, input) {
  const next = await mutate(id, (doc) => {
    doc.status = projectStatus(doc);
    delete doc.visibility;
    if ("title" in input) {
      const title = cleanLine(input.title, MAX_TITLE, "Title", { required: true });
      if (title !== doc.title) noteIntroInputs(doc);
      doc.title = title;
    }
    if ("description" in input) doc.description = cleanLine(input.description, MAX_DESCRIPTION, "Description");
    const status = readStatus(input);
    if (status) doc.status = status;
    return doc;
  });
  return toAdminProject(next);
}

export async function setEdgeVideo(id, role, input) {
  if (role !== "intro" && role !== "ending") throw httpError(400, "That upload path is not valid.");
  if (input === null) {
    let previousPath = null;
    const next = await mutate(id, (doc) => {
      if (role === "intro") assertIntroEditable(doc);
      previousPath = doc[role]?.pathname || null;
      if (previousPath) noteSourceChange(doc);
      doc[role] = null;
      if (role === "intro") resetIntroJob(doc);
      return doc;
    });
    if (previousPath) await deleteStored(previousPath);
    return toAdminProject(next);
  }
  const asset = await normalizeAsset(id, role, input);
  let previousPath = null;
  const next = await mutate(id, (doc) => {
    if (role === "intro") assertIntroEditable(doc);
    previousPath = doc[role]?.pathname || null;
    if (previousPath !== asset.pathname) noteSourceChange(doc);
    doc[role] = asset;
    if (role === "intro") resetIntroJob(doc);
    return doc;
  });
  if (previousPath && previousPath !== asset.pathname) await deleteStored(previousPath);
  return toAdminProject(next);
}

export async function setCover(id, input) {
  if (input === null) {
    let previousPath = null;
    const next = await mutate(id, (doc) => {
      const before = introCoverRef(doc.cover);
      previousPath = doc.cover?.pathname || null;
      doc.cover = null;
      if (before) noteIntroInputs(doc);
      return doc;
    });
    if (previousPath) await deleteStored(previousPath);
    return toAdminProject(next);
  }
  const asset = await normalizeAsset(id, "cover", input);
  let previousPath = null;
  const next = await mutate(id, (doc) => {
    const before = JSON.stringify(introCoverRef(doc.cover));
    previousPath = doc.cover?.pathname || null;
    doc.cover = asset;
    if (before !== JSON.stringify(introCoverRef(doc.cover))) noteIntroInputs(doc);
    return doc;
  });
  if (previousPath && previousPath !== asset.pathname) await deleteStored(previousPath);
  return toAdminProject(next);
}

async function normalizeAsset(projectId, role, input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw httpError(400, "That upload is not valid.");
  }
  assertPathname(input.pathname, projectId, role);
  const filename = cleanFilename(input.filename);
  const contentType =
    role === "cover" ? normalizeImageType(input.contentType, filename) : normalizeVideoType(input.contentType, filename);
  if (!contentType) {
    throw httpError(
      400,
      role === "cover" ? "Upload a jpeg, png, webp, or gif image." : "Upload an mp4, webm, mov, or mkv video.",
    );
  }
  const stored = await assertStored(input.pathname);
  return {
    pathname: input.pathname,
    filename,
    contentType: stored.contentType || contentType,
    size: stored.size,
    uploadedAt: new Date().toISOString(),
  };
}

export async function deleteProject(id) {
  requireProjectId(id);
  const doc = await getStore().get(id);
  if (!doc) throw httpError(404, "That project is not available.");
  const removed = await getStore().remove(id);
  if (!removed) throw httpError(404, "That project is not available.");
  const paths = [
    doc.intro?.pathname,
    doc.ending?.pathname,
    doc.cover?.pathname,
    doc.render?.outputPathname,
    doc.previewRender?.outputPathname,
  ];
  for (const step of doc.steps) paths.push(step.video?.pathname);
  await Promise.all(paths.filter(Boolean).map((pathname) => deleteStored(pathname)));
  return { ok: true };
}

export async function addStep(id, input = {}) {
  const step = {
    id: randomUUID(),
    title: cleanLine(input.title, MAX_STEP_TITLE, "Title"),
    subtitle: cleanLine(input.subtitle, MAX_SUBTITLE, "Description"),
    preview: false,
    video: null,
  };
  const next = await mutate(id, (doc) => {
    if (doc.steps.length >= MAX_STEPS) throw httpError(400, "This project already has 40 steps.");
    const final = doc.steps[doc.steps.length - 1];
    doc.steps = [...doc.steps.slice(0, -1), step, final];
    if (step.title || step.subtitle) noteSourceChange(doc);
    return doc;
  });
  return toAdminProject(next);
}

export async function updateStep(projectId, stepId, input) {
  if (!isProjectId(stepId)) throw httpError(404, "That step was not found.");
  let previousPath = null;
  let nextAsset = undefined;
  if ("video" in input && input.video) nextAsset = await normalizeAsset(projectId, "step", input.video);
  const next = await mutate(projectId, (doc) => {
    const step = doc.steps.find((item) => item.id === stepId);
    if (!step) throw httpError(404, "That step was not found.");
    if (isFinalStep(step) && ("title" in input || "subtitle" in input || "video" in input || "preview" in input)) {
      throw httpError(400, "Final step stays last and plays the end screen.");
    }
    if ("preview" in input) {
      if (typeof input.preview !== "boolean") throw httpError(400, "Preview must be true or false.");
      if (input.preview !== (step.preview === true)) notePreviewChange(doc);
      step.preview = input.preview;
    }
    if ("title" in input) {
      const title = cleanLine(input.title, MAX_STEP_TITLE, "Title");
      if (title !== step.title) noteSourceChange(doc);
      step.title = title;
    }
    if ("subtitle" in input) {
      const subtitle = cleanLine(input.subtitle, MAX_SUBTITLE, "Description");
      if (subtitle !== step.subtitle) noteSourceChange(doc);
      step.subtitle = subtitle;
    }
    if ("video" in input) {
      previousPath = step.video?.pathname || null;
      if (input.video === null) {
        if (previousPath) noteSourceChange(doc);
        step.video = null;
      } else {
        if (previousPath !== nextAsset.pathname) noteSourceChange(doc);
        step.video = nextAsset;
      }
    }
    return doc;
  });
  if (previousPath && previousPath !== nextAsset?.pathname) await deleteStored(previousPath);
  return toAdminProject(next);
}

export async function deleteStep(projectId, stepId) {
  if (!isProjectId(stepId)) throw httpError(404, "That step was not found.");
  let previousPath = null;
  const next = await mutate(projectId, (doc) => {
    const step = doc.steps.find((item) => item.id === stepId);
    if (!step) throw httpError(404, "That step was not found.");
    if (isFinalStep(step)) throw httpError(400, "Final step stays on the project.");
    previousPath = step.video?.pathname || null;
    doc.steps = doc.steps.filter((item) => item.id !== stepId);
    noteSourceChange(doc);
    return doc;
  });
  if (previousPath) await deleteStored(previousPath);
  return toAdminProject(next);
}

export async function reorderSteps(projectId, ids) {
  const next = await mutate(projectId, (doc) => {
    if (!Array.isArray(ids)) throw httpError(400, "The step order is invalid.");
    const byId = new Map(doc.steps.map((step) => [step.id, step]));
    if (ids.length !== doc.steps.length) throw httpError(400, "The step order is incomplete.");
    const ordered = [];
    for (const id of ids) {
      const step = byId.get(id);
      if (!step || ordered.includes(step)) throw httpError(400, "The step order is invalid.");
      ordered.push(step);
    }
    const final = ordered[ordered.length - 1];
    if (!isFinalStep(final) || final.title !== FINAL_STEP_TITLE) {
      throw httpError(400, "Final step stays last.");
    }
    const same = ordered.every((step, index) => step.id === doc.steps[index].id);
    doc.steps = ordered;
    if (!same) noteSourceChange(doc);
    return doc;
  });
  return toAdminProject(next);
}

export async function queueRender(id) {
  const next = await mutate(id, (doc) => {
    if (doc.render.status === "rendering" || doc.render.status === "publishing") {
      throw httpError(409, "A render is already running.");
    }
    const plan = buildRenderPlan(doc);
    if (!plan.ok) throw httpError(400, `Add ${plan.missing.join(", ")} before rendering.`);
    const now = new Date().toISOString();
    doc.render.status = "queued";
    doc.render.renderJobId = randomUUID();
    doc.render.claimedAt = null;
    doc.render.queuedAt = now;
    doc.render.updatedAt = now;
    doc.render.log = "";
    doc.render.error = "";
    doc.render.stale = false;
    return doc;
  });
  return toAdminProject(next);
}

export async function queuePreviewRender(id) {
  const next = await mutate(id, (doc) => {
    const job = ensurePreviewRender(doc);
    if (previewBusy(doc)) {
      throw httpError(409, job.status === "publishing" ? "The preview is being published." : "A preview render is already running.");
    }
    const plan = buildRenderPlan(doc, { preview: true });
    if (!plan.ok) throw httpError(400, `Add ${plan.missing.join(", ")} before rendering the preview.`);
    const now = new Date().toISOString();
    job.status = "queued";
    job.jobId = randomUUID();
    job.claimedAt = null;
    job.queuedAt = now;
    job.updatedAt = now;
    job.log = "";
    job.error = "";
    job.stale = false;
    return doc;
  });
  return toAdminProject(next);
}

export async function queuePreviewPublish(id) {
  const next = await mutate(id, (doc) => {
    const job = ensurePreviewRender(doc);
    if (job.status === "publishing") throw httpError(409, "The preview is already being published.");
    if (job.status !== "done" || !job.outputPathname) {
      throw httpError(409, "Render the preview before publishing it.");
    }
    if (job.stale) {
      throw httpError(409, "Render the preview again before publishing. The steps changed after this cut.");
    }
    const now = new Date().toISOString();
    job.status = "publishing";
    job.publishJobId = randomUUID();
    job.claimedAt = null;
    job.queuedAt = now;
    job.updatedAt = now;
    job.error = "";
    return doc;
  });
  return toAdminProject(next);
}

export async function queueIntro(id) {
  const next = await mutate(id, (doc) => {
    const job = ensureIntroJob(doc);
    if (job.status === "queued" || job.status === "rendering") {
      throw httpError(409, "An intro video is already queued.");
    }
    if (!String(doc.title || "").trim()) {
      throw httpError(400, "Add a project name before generating the intro.");
    }
    if (!introCoverRef(doc.cover)) {
      throw httpError(400, "Add a cover image before generating the intro.");
    }
    const now = new Date().toISOString();
    job.status = "queued";
    job.jobId = randomUUID();
    job.claimedAt = null;
    job.queuedAt = now;
    job.updatedAt = now;
    job.log = "";
    job.error = "";
    job.stale = false;
    return doc;
  });
  return toAdminProject(next);
}

export async function queuePublish(id) {
  const next = await mutate(id, (doc) => {
    if (doc.render.status !== "preview" || !doc.render.outputPathname) {
      throw httpError(409, "Preview the render before publishing.");
    }
    if (doc.render.stale) {
      throw httpError(409, "Render again before publishing. The project changed after this cut.");
    }
    const now = new Date().toISOString();
    doc.render.status = "publishing";
    doc.render.publishJobId = randomUUID();
    doc.render.claimedAt = null;
    doc.render.queuedAt = now;
    doc.render.updatedAt = now;
    doc.render.error = "";
    return doc;
  });
  return toAdminProject(next);
}

export async function claimNextJob(now = Date.now()) {
  const projects = await getStore().list();
  const candidates = [];
  for (const doc of projects) {
    if (introClaimKind(doc, now)) {
      candidates.push({
        doc,
        kind: "intro",
        stamp: doc.introJob?.queuedAt || doc.introJob?.updatedAt || doc.updatedAt || "",
      });
    }
    if (previewClaimKind(doc, now)) {
      candidates.push({
        doc,
        kind: previewClaimKind(doc, now),
        stamp: doc.previewRender?.queuedAt || doc.previewRender?.updatedAt || doc.updatedAt || "",
      });
    }
    const kind = claimKind(doc, now);
    if (kind) candidates.push({ doc, kind, stamp: claimStamp(doc) });
  }
  candidates.sort((a, b) => String(a.stamp).localeCompare(String(b.stamp)));

  for (const candidate of candidates) {
    let failedPlan = null;
    const next = await getStore().update(candidate.doc.id, (doc) => {
      if (candidate.kind === "intro") {
        if (introClaimKind(doc, now) !== "intro") skip();
        const job = ensureIntroJob(doc);
        if (!introCoverRef(doc.cover) || !String(doc.title || "").trim()) {
          job.status = "failed";
          job.error = "Add a cover image before generating the intro.";
          job.claimedAt = null;
          job.updatedAt = new Date(now).toISOString();
          failedPlan = true;
          return doc;
        }
        const stamp = new Date(now).toISOString();
        job.status = "rendering";
        job.claimedAt = stamp;
        job.updatedAt = stamp;
        job.log = "";
        job.error = "";
        return doc;
      }
      if (candidate.kind === "preview-publish") {
        if (previewClaimKind(doc, now) !== "preview-publish") skip();
        const job = ensurePreviewRender(doc);
        if (!job.outputPathname) {
          job.status = "failed";
          job.error = "The preview file is missing.";
          job.claimedAt = null;
          failedPlan = true;
          return doc;
        }
        const stamp = new Date(now).toISOString();
        job.claimedAt = stamp;
        job.updatedAt = stamp;
        job.error = "";
        return doc;
      }
      if (candidate.kind === "preview") {
        if (previewClaimKind(doc, now) !== "preview") skip();
        const job = ensurePreviewRender(doc);
        const plan = buildRenderPlan(doc, { preview: true });
        if (!plan.ok) {
          job.status = "failed";
          job.error = `Add ${plan.missing.join(", ")} before rendering the preview.`;
          job.claimedAt = null;
          job.updatedAt = new Date(now).toISOString();
          failedPlan = true;
          return doc;
        }
        const stamp = new Date(now).toISOString();
        job.status = "rendering";
        job.claimedAt = stamp;
        job.updatedAt = stamp;
        job.log = "";
        job.error = "";
        return doc;
      }
      const kind = claimKind(doc, now);
      if (kind !== candidate.kind) skip();
      if (kind === "render") {
        const plan = buildRenderPlan(doc);
        if (!plan.ok) {
          doc.render.status = "failed";
          doc.render.error = `Add ${plan.missing.join(", ")} before rendering.`;
          doc.render.claimedAt = null;
          doc.render.updatedAt = new Date(now).toISOString();
          failedPlan = true;
          return doc;
        }
      }
      if (kind === "publish" && !doc.render.outputPathname) {
        doc.render.status = "failed";
        doc.render.error = "The rendered file is missing.";
        doc.render.claimedAt = null;
        failedPlan = true;
        return doc;
      }
      const stamp = new Date(now).toISOString();
      doc.render.status = kind === "publish" ? "publishing" : "rendering";
      doc.render.claimedAt = stamp;
      doc.render.updatedAt = stamp;
      doc.render.log = "";
      doc.render.error = "";
      return doc;
    });
    if (!next || failedPlan) continue;
    return { kind: candidate.kind, project: next };
  }
  return null;
}

export function jobPayload(kind, doc) {
  if (kind === "intro") {
    return {
      kind,
      projectId: doc.id,
      jobId: doc.introJob.jobId,
      title: doc.title,
      cover: introCoverRef(doc.cover),
    };
  }
  if (kind === "publish") {
    return {
      kind,
      projectId: doc.id,
      jobId: doc.render.publishJobId,
      title: doc.title,
      description: doc.description,
      outputPathname: doc.render.outputPathname,
    };
  }
  if (kind === "preview-publish") {
    return {
      kind,
      projectId: doc.id,
      jobId: doc.previewRender.publishJobId,
      title: `${doc.title} (preview)`,
      description: doc.description,
      outputPathname: doc.previewRender.outputPathname,
      playlist: PREVIEW_PLAYLIST,
    };
  }
  if (kind === "preview") {
    // Same shape as a render job, so the worker renders it the same way.
    const plan = buildRenderPlan(doc, { preview: true });
    return {
      kind,
      projectId: doc.id,
      jobId: doc.previewRender.jobId,
      title: doc.title,
      description: doc.description,
      segments: plan.ok ? plan.segments : [],
    };
  }
  const plan = buildRenderPlan(doc);
  return {
    kind,
    projectId: doc.id,
    jobId: doc.render.renderJobId,
    title: doc.title,
    description: doc.description,
    segments: plan.ok ? plan.segments : [],
  };
}

function clip(value, max) {
  const text = typeof value === "string" ? value : "";
  if (text.length <= max) return text;
  return text.slice(text.length - max);
}

export async function reportJob(input) {
  const projectId = requireProjectId(input.projectId);
  const kind = ["publish", "render", "intro", "preview", "preview-publish"].includes(input.kind) ? input.kind : "";
  if (!kind) throw httpError(400, "The job kind is not valid.");
  if (typeof input.jobId !== "string" || !isProjectId(input.jobId)) {
    throw httpError(400, "The job id is not valid.");
  }
  const status = input.status;
  const allowed =
    kind === "intro"
      ? ["done", "failed"]
      : kind === "preview"
        ? ["preview", "done", "failed"]
        : kind === "preview-publish"
          ? ["published", "failed"]
          : ["preview", "failed", "published"];
  if (!allowed.includes(status)) throw httpError(400, "The job status is not valid.");

  let output = null;
  if ((kind === "render" && status === "preview") || (kind === "preview" && status !== "failed")) {
    assertPathname(input.outputPathname, projectId, "render");
    output = await assertStored(input.outputPathname);
  }
  if (kind === "intro" && status === "done") {
    assertPathname(input.outputPathname, projectId, "intro");
    if (input.outputPathname !== introOutputPath(projectId, input.jobId)) {
      throw httpError(400, "That upload path is not valid.");
    }
    output = await assertStored(input.outputPathname);
  }

  let replacedIntro = null;
  let replacedPreview = null;
  const next = await getStore().update(projectId, (doc) => {
    if (kind === "preview-publish") {
      const job = ensurePreviewRender(doc);
      if (job.publishJobId !== input.jobId || job.status !== "publishing") {
        if (status === "published" && job.status === "published" && job.youtubeVideoId === input.youtubeVideoId) return doc;
        skip();
      }
      const now = new Date().toISOString();
      job.log = clip(input.log, MAX_LOG);
      job.updatedAt = now;
      job.claimedAt = null;
      if (status === "failed") {
        job.error = clip(input.error || "The job failed.", 500);
        job.status = "done";
        return doc;
      }
      const videoId = typeof input.youtubeVideoId === "string" ? input.youtubeVideoId.trim() : "";
      if (!YOUTUBE_ID_RE.test(videoId)) throw httpError(400, "The YouTube video id is not valid.");
      job.status = "published";
      job.error = typeof input.warning === "string" ? clip(input.warning, 500) : "";
      job.youtubeVideoId = videoId;
      job.youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
      job.youtubeMock = Boolean(input.youtubeMock);
      return doc;
    }
    if (kind === "preview") {
      const job = ensurePreviewRender(doc);
      if (job.jobId !== input.jobId || job.status !== "rendering") {
        if (status !== "failed" && job.status === "done" && job.outputPathname === input.outputPathname) return doc;
        skip();
      }
      const now = new Date().toISOString();
      job.log = clip(input.log, MAX_LOG);
      job.updatedAt = now;
      job.claimedAt = null;
      if (status === "failed") {
        job.error = clip(input.error || "The job failed.", 500);
        job.status = "failed";
        return doc;
      }
      const previous = job.outputPathname || null;
      job.status = "done";
      job.error = "";
      job.outputPathname = input.outputPathname;
      job.outputSize = output.size;
      job.stale = false;
      if (previous && previous !== input.outputPathname) replacedPreview = previous;
      return doc;
    }
    if (kind === "intro") {
      const job = ensureIntroJob(doc);
      if (job.jobId !== input.jobId || job.status !== "rendering") skip();
      const now = new Date().toISOString();
      job.log = clip(input.log, MAX_LOG);
      job.updatedAt = now;
      job.claimedAt = null;
      if (status === "failed") {
        job.error = clip(input.error || "The job failed.", 500);
        job.status = "failed";
        return doc;
      }
      const previous = doc.intro?.pathname || null;
      doc.intro = {
        pathname: input.outputPathname,
        filename: "intro.mp4",
        contentType: "video/mp4",
        size: output.size,
        uploadedAt: now,
      };
      job.status = "done";
      job.error = "";
      if (previous && previous !== input.outputPathname) {
        replacedIntro = previous;
        noteSourceChange(doc);
      }
      return doc;
    }
    const expectedId = kind === "publish" ? doc.render.publishJobId : doc.render.renderJobId;
    const expectedStatus = kind === "publish" ? "publishing" : "rendering";
    if (expectedId !== input.jobId || doc.render.status !== expectedStatus) {
      const samePreview =
        kind === "render" &&
        status === "preview" &&
        doc.render.status === "preview" &&
        doc.render.outputPathname === input.outputPathname;
      const samePublish =
        kind === "publish" &&
        status === "published" &&
        doc.render.status === "published" &&
        doc.render.youtubeVideoId === input.youtubeVideoId;
      if (!samePreview && !samePublish) skip();
      return doc;
    }
    const now = new Date().toISOString();
    doc.render.log = clip(input.log, MAX_LOG);
    doc.render.updatedAt = now;
    doc.render.claimedAt = null;
    if (status === "failed") {
      doc.render.error = clip(input.error || "The job failed.", 500);
      doc.render.status = kind === "publish" ? "preview" : "failed";
      return doc;
    }
    if (kind === "render") {
      doc.render.status = "preview";
      doc.render.error = "";
      doc.render.outputPathname = input.outputPathname;
      doc.render.outputSize = output.size;
      doc.render.stale = false;
      return doc;
    }
    const videoId = typeof input.youtubeVideoId === "string" ? input.youtubeVideoId.trim() : "";
    if (!YOUTUBE_ID_RE.test(videoId)) throw httpError(400, "The YouTube video id is not valid.");
    doc.render.status = "published";
    doc.render.error = "";
    doc.render.youtubeVideoId = videoId;
    doc.render.youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
    doc.render.youtubeMock = Boolean(input.youtubeMock);
    return doc;
  });

  if (next && replacedIntro && next.intro?.pathname !== replacedIntro) await deleteStored(replacedIntro);
  if (next && replacedPreview && next.render?.outputPathname !== replacedPreview) await deleteStored(replacedPreview);

  if (!next) {
    const current = await getStore().get(projectId);
    if (!current) throw httpError(404, "That project is not available.");
    return { ok: true, ignored: true, project: toAdminProject(current) };
  }
  return { ok: true, ignored: false, project: toAdminProject(next) };
}

export async function findAsset(pathname) {
  let parsed;
  try {
    parsed = assertPathname(pathname);
  } catch {
    return null;
  }
  const doc = await getStore().get(parsed.projectId);
  if (!doc) return null;
  if (doc.cover?.pathname === pathname) return { doc, asset: doc.cover, role: "cover" };
  const assets = [doc.intro, doc.ending, ...doc.steps.map((step) => step.video)];
  for (const asset of assets) {
    if (asset?.pathname === pathname) return { doc, asset, role: parsed.role };
  }
  if (doc.previewRender?.outputPathname === pathname) {
    return {
      doc,
      role: "preview",
      asset: {
        pathname,
        contentType: "video/mp4",
        filename: "preview.mp4",
        size: doc.previewRender.outputSize || 0,
      },
    };
  }
  if (doc.render?.outputPathname === pathname) {
    return {
      doc,
      role: "render",
      asset: { pathname, contentType: "video/mp4", filename: "render.mp4", size: doc.render.outputSize || 0 },
    };
  }
  return null;
}

export function renderOutputPath(projectId, jobId) {
  return `projects/${projectId}/render/${jobId}.mp4`;
}

export { introOutputPath };
