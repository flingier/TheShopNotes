import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import login from "../api/login.js";
import { handleMedia } from "../lib/media-http.js";
import { handleBench, handleProjects } from "../lib/project-http.js";
import { buildRenderPlan } from "../lib/render-plan.js";
import { createFileStore, getStore, setStoreForTests } from "../lib/store.js";
import { handleLocalUpload, handleUploadRoute, handleWorkerOutput } from "../lib/upload-http.js";
import { handleWorker } from "../lib/worker-http.js";
import { hashPassword } from "../lib/password.js";
import { BENCH_PROJECT_IDS, seedBenchProjects } from "../lib/bench-seed.js";
import { blankRender } from "../lib/projects.js";
import { projectRequestParts } from "../lib/query.js";
import { editorProject } from "../src/editor-state.js";

const PASSWORD = "correct horse battery staple";
const SECRET = "test-session-secret-should-be-long-enough";
const WORKER = "worker-token-should-be-long-enough-ok";

let passwordHash;
let server;
let port;
let root;
let storeFile;

function request({ method = "GET", path = "/", headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { hostname: "127.0.0.1", port, method, path, headers },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks);
          const type = String(res.headers["content-type"] || "");
          let payload = null;
          if (type.includes("json") && raw.length) payload = JSON.parse(raw.toString("utf8"));
          resolve({ status: res.statusCode, headers: res.headers, payload, raw });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

async function dispatch(req, res) {
  const path = (req.url || "").split("?")[0];
  if (path === "/api/login") return login(req, res);
  if (path === "/api/upload") return handleUploadRoute(req, res);
  if (path === "/api/local-upload") return handleLocalUpload(req, res);
  if (path === "/api/worker") return handleWorker(req, res);
  if (path === "/api/worker-output") return handleWorkerOutput(req, res);
  if (path === "/api/media") return handleMedia(req, res);
  if (path === "/api/bench") return handleBench(req, res);
  if (path === "/api/projects") return handleProjects(req, res, []);
  if (path.startsWith("/api/projects/")) {
    const params = new URLSearchParams((req.url || "").split("?")[1] || "");
    const values = params.getAll("path");
    req.query = { ...(req.query || {}), path: values.length > 1 ? values : values[0] };
    return handleProjects(req, res, projectRequestParts(req));
  }
  res.writeHead(404);
  res.end();
}

async function loginCookie() {
  const signedIn = await request({
    method: "POST",
    path: "/api/login",
    headers: { "Content-Type": "application/json", "X-Real-Ip": "203.0.113.40" },
    body: JSON.stringify({ username: "admin", password: PASSWORD }),
  });
  assert.equal(signedIn.status, 200, signedIn.raw.toString());
  const setCookie = signedIn.headers["set-cookie"];
  const line = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return line.split(";")[0];
}

describe("projects", { concurrency: false }, () => {
  before(async () => {
    passwordHash = await hashPassword(PASSWORD);
    server = createServer((req, res) => {
      Promise.resolve(dispatch(req, res)).catch((error) => {
        if (!res.headersSent) {
          res.writeHead(500);
          res.end(error instanceof Error ? error.message : "error");
        }
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
  });

  after(() => {
    rmSync(root, { recursive: true, force: true });
    return new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "shop-notes-projects-"));
    storeFile = join(root, "projects.json");
    setStoreForTests(createFileStore(storeFile));
    process.env.ADMIN_USERNAME = "admin";
    process.env.ADMIN_PASSWORD_HASH = passwordHash;
    process.env.SESSION_SECRET = SECRET;
    process.env.WORKER_TOKEN = WORKER;
    process.env.LOCAL_BLOB_DIR = join(root, "blobs");
    process.env.DATABASE_URL = "";
    process.env.POSTGRES_URL = "";
    process.env.BLOB_READ_WRITE_TOKEN = "";
    process.env.BLOB_STORE_ID = "";
    process.env.VERCEL = "";
    delete process.env.VERCEL_ENV;
  });

  test("a render plan is intro, optional title cards, step videos, then ending", () => {
    const missing = buildRenderPlan({ intro: null, ending: null, steps: [{ video: null }] });
    assert.equal(missing.ok, false);
    assert.match(missing.missing.join(", "), /intro/);
    assert.doesNotMatch(missing.missing.join(", "), /ending/);

    const noEnding = buildRenderPlan({
      intro: { pathname: "projects/p/intro/a.mp4" },
      ending: null,
      steps: [{ title: "", subtitle: "", video: { pathname: "projects/p/step/b.mp4" } }],
    });
    assert.equal(noEnding.ok, true);
    assert.deepEqual(
      noEnding.segments.map((segment) => segment.label),
      ["intro", "step-1", "end-screen"],
    );

    const plan = buildRenderPlan({
      intro: { pathname: "projects/p/intro/a.mp4" },
      ending: { pathname: "projects/p/ending/c.mp4" },
      steps: [
        { title: "Wings", subtitle: "First cut", video: { pathname: "projects/p/step/b.mp4" } },
        { title: "", subtitle: "", video: { pathname: "projects/p/step/d.mp4" } },
      ],
    });
    assert.equal(plan.ok, true);
    assert.deepEqual(
      plan.segments.map((segment) => segment.type),
      ["video", "title", "video", "video", "video", "endscreen"],
    );
    assert.equal(plan.segments.at(-1).label, "end-screen");
    assert.equal(plan.segments[1].title, "Wings");
    assert.equal(blankRender().status, "idle");
  });

  test("a preview render plan keeps only the steps marked for preview", () => {
    const project = {
      intro: { pathname: "projects/p/intro/a.mp4" },
      ending: null,
      steps: [
        { title: "Wings", subtitle: "", preview: true, video: { pathname: "projects/p/step/b.mp4" } },
        { title: "Skipped", subtitle: "", preview: false, video: null },
        { title: "", subtitle: "", preview: true, video: { pathname: "projects/p/step/d.mp4" } },
      ],
    };
    const full = buildRenderPlan(project);
    assert.equal(full.ok, false);
    assert.match(full.missing.join(", "), /step 2/);
    const plan = buildRenderPlan(project, { preview: true });
    assert.equal(plan.ok, true);
    assert.deepEqual(
      plan.segments.map((segment) => segment.label),
      ["intro", "step-1-title", "step-1", "step-3", "end-screen"],
    );
    const none = buildRenderPlan(
      { ...project, steps: project.steps.map((step) => ({ ...step, preview: false })) },
      { preview: true },
    );
    assert.equal(none.ok, false);
    assert.match(none.missing.join(", "), /marked for preview/);
  });

  test("private projects stay off the public list and anonymous edits are refused", async () => {
    const cookie = await loginCookie();
    const created = await request({
      method: "POST",
      path: "/api/projects",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Floats", description: "A hull", status: "private" }),
    });
    assert.equal(created.status, 201);
    const id = created.payload.project.id;

    const hidden = await request({ path: "/api/projects" });
    assert.equal(hidden.status, 200);
    assert.deepEqual(hidden.payload.projects, []);
    const benchHidden = await request({ path: "/api/bench" });
    assert.deepEqual(benchHidden.payload.projects, []);
    const missing = await request({ path: `/api/projects/${id}` });
    assert.equal(missing.status, 404);

    const visible = await request({ path: `/api/projects/${id}`, headers: { Cookie: cookie } });
    assert.equal(visible.status, 200);
    assert.equal(visible.payload.project.status, "private");

    const refused = await request({
      method: "PATCH",
      path: `/api/projects/${id}`,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "public" }),
    });
    assert.equal(refused.status, 401);

    const opened = await request({
      method: "PATCH",
      path: `/api/projects/${id}`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ status: "public", description: "A hull in the water" }),
    });
    assert.equal(opened.status, 200);
    const listed = await request({ path: "/api/projects" });
    assert.equal(listed.payload.projects.length, 1);
    assert.equal(listed.payload.projects[0].title, "Floats");
    assert.equal(listed.payload.projects[0].intro, undefined);
    const bench = await request({ path: "/api/bench" });
    assert.equal(bench.payload.projects[0].title, "Floats");
    assert.equal(bench.payload.projects[0].status, "public");
  });

  test("preview stays off the detail page and old visibility values become statuses", async () => {
    const cookie = await loginCookie();
    const created = await request({
      method: "POST",
      path: "/api/projects",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Jetboard", description: "A short hull", status: "preview" }),
    });
    const id = created.payload.project.id;
    assert.equal(created.payload.project.status, "preview");
    assert.deepEqual((await request({ path: "/api/projects" })).payload.projects, []);
    assert.equal((await request({ path: `/api/projects/${id}` })).status, 404);

    const ticket = await request({
      method: "POST",
      path: "/api/upload",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        projectId: id,
        role: "cover",
        filename: "cover.png",
        contentType: "image/png",
        size: 8,
      }),
    });
    assert.equal(ticket.status, 200, ticket.raw.toString());
    const put = await request({
      method: "PUT",
      path: "/api/local-upload",
      headers: {
        Authorization: `Bearer ${ticket.payload.token}`,
        "Content-Type": "image/png",
        "Content-Length": "8",
      },
      body: Buffer.from("png-data"),
    });
    assert.equal(put.status, 200, put.raw.toString());
    const saved = await request({
      method: "PATCH",
      path: `/api/projects/${id}`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        cover: {
          pathname: ticket.payload.pathname,
          filename: "cover.png",
          contentType: "image/png",
        },
      }),
    });
    assert.equal(saved.status, 200, saved.raw.toString());

    const bench = await request({ path: "/api/bench" });
    assert.equal(bench.payload.projects.length, 1);
    assert.equal(bench.payload.projects[0].status, "preview");
    assert.equal(bench.payload.projects[0].description, "A short hull");
    assert.equal(bench.payload.projects[0].href, undefined);
    const cover = await request({
      path: `/api/media?pathname=${encodeURIComponent(bench.payload.projects[0].coverPathname)}`,
    });
    assert.equal(cover.status, 200);
    assert.equal(cover.raw.toString(), "png-data");

    const rows = JSON.parse(readFileSync(storeFile, "utf8"));
    rows.push({
      id: "11111111-1111-4111-8111-111111111111",
      title: "Legacy",
      description: "Old public row",
      visibility: "public",
      intro: null,
      ending: null,
      steps: [],
      render: blankRender(),
      createdAt: "2020-01-01T00:00:00.000Z",
      updatedAt: "2020-01-01T00:00:00.000Z",
      version: 1,
    });
    writeFileSync(storeFile, JSON.stringify(rows));
    const migrated = await request({ path: "/api/bench" });
    const legacy = migrated.payload.projects.find((item) => item.title === "Legacy");
    assert.equal(legacy.status, "public");
    const stored = JSON.parse(readFileSync(storeFile, "utf8")).find((item) => item.title === "Legacy");
    assert.equal(stored.status, "public");
    assert.equal(stored.visibility, undefined);

    const opened = await request({
      method: "PATCH",
      path: `/api/projects/${id}`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ status: "public" }),
    });
    assert.equal(opened.status, 200);
    const detail = await request({ path: `/api/projects/${id}` });
    assert.equal(detail.status, 200);
    assert.ok(Array.isArray(detail.payload.project.steps));
    assert.equal(detail.payload.project.cover, undefined);
  });

  test("steps can be added, reordered, and removed", async () => {
    const cookie = await loginCookie();
    const created = await request({
      method: "POST",
      path: "/api/projects",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Drives", status: "public" }),
    });
    const id = created.payload.project.id;
    const first = await request({
      method: "POST",
      path: `/api/projects/${id}/steps`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Frame", subtitle: "Tube" }),
    });
    const second = await request({
      method: "POST",
      path: `/api/projects/${id}/steps`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Wheels" }),
    });
    const steps = second.payload.project.steps;
    assert.deepEqual(
      steps.map((step) => step.title),
      ["Frame", "Wheels", "Final step"],
    );
    const reversed = await request({
      method: "POST",
      path: `/api/projects/${id}/reorder`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ ids: [steps[1].id, steps[0].id, steps[2].id] }),
    });
    assert.deepEqual(
      reversed.payload.project.steps.map((step) => step.title),
      ["Wheels", "Frame", "Final step"],
    );
    const removed = await request({
      method: "DELETE",
      path: `/api/projects/${id}/steps/${steps[1].id}`,
      headers: { Cookie: cookie },
    });
    assert.deepEqual(
      removed.payload.project.steps.map((step) => step.title),
      ["Frame", "Final step"],
    );
    assert.equal(first.status, 201);
  });

  test("uploads, render queue, and worker reports stay behind their own credentials", async () => {
    const cookie = await loginCookie();
    const created = await request({
      method: "POST",
      path: "/api/projects",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Flies", status: "private" }),
    });
    const id = created.payload.project.id;
    const step = await request({
      method: "POST",
      path: `/api/projects/${id}/steps`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Ribs", subtitle: "Balsa" }),
    });
    const stepId = step.payload.project.steps[0].id;

    const blocked = await request({ path: "/api/upload" });
    assert.equal(blocked.status, 401);
    const mode = await request({ path: "/api/upload", headers: { Cookie: cookie } });
    assert.deepEqual(mode.payload, { mode: "local" });

    async function upload(role) {
      const ticket = await request({
        method: "POST",
        path: "/api/upload",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          projectId: id,
          role,
          filename: `${role}.mp4`,
          contentType: "video/mp4",
          size: 4,
        }),
      });
      assert.equal(ticket.status, 200, ticket.raw.toString());
      const put = await request({
        method: "PUT",
        path: "/api/local-upload",
        headers: {
          Authorization: `Bearer ${ticket.payload.token}`,
          "Content-Type": "video/mp4",
          "Content-Length": "4",
        },
        body: Buffer.from("clip"),
      });
      assert.equal(put.status, 200, put.raw.toString());
      return {
        pathname: ticket.payload.pathname,
        filename: `${role}.mp4`,
        contentType: "video/mp4",
        size: 4,
      };
    }

    const intro = await upload("intro");
    const ending = await upload("ending");
    const video = await upload("step");
    const saved = await request({
      method: "PATCH",
      path: `/api/projects/${id}`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ intro, ending }),
    });
    assert.equal(saved.status, 200, saved.raw.toString());
    const withStep = await request({
      method: "PATCH",
      path: `/api/projects/${id}/steps/${stepId}`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ video }),
    });
    assert.equal(withStep.payload.project.steps[0].video.filename, "step.mp4");

    const early = await request({
      method: "POST",
      path: `/api/projects/${id}/render`,
      headers: { Cookie: cookie },
    });
    assert.equal(early.status, 200);

    const stranger = await request({
      method: "POST",
      path: "/api/worker",
      headers: { "Content-Type": "application/json", Authorization: "Bearer nope" },
      body: JSON.stringify({ action: "claim" }),
    });
    assert.equal(stranger.status, 401);

    const claim = await request({
      method: "POST",
      path: "/api/worker",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${WORKER}` },
      body: JSON.stringify({ action: "claim" }),
    });
    assert.equal(claim.payload.job.kind, "render");
    assert.deepEqual(
      claim.payload.job.segments.map((segment) => segment.type),
      ["video", "title", "video", "video", "endscreen"],
    );
    const again = await request({
      method: "POST",
      path: "/api/worker",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${WORKER}` },
      body: JSON.stringify({ action: "claim" }),
    });
    assert.equal(again.payload.job, null);

    const output = await request({
      method: "PUT",
      path: `/api/worker-output?projectId=${id}&jobId=${claim.payload.job.jobId}`,
      headers: { Authorization: `Bearer ${WORKER}`, "Content-Type": "video/mp4" },
      body: Buffer.from("render-bytes"),
    });
    assert.equal(output.status, 200, output.raw.toString());
    const reported = await request({
      method: "POST",
      path: "/api/worker",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${WORKER}` },
      body: JSON.stringify({
        action: "report",
        kind: "render",
        projectId: id,
        jobId: claim.payload.job.jobId,
        status: "preview",
        outputPathname: output.payload.pathname,
        log: "ok",
      }),
    });
    assert.equal(reported.payload.ok, true);

    const media = await request({
      path: `/api/media?pathname=${encodeURIComponent(output.payload.pathname)}`,
      headers: { Cookie: cookie, Range: "bytes=0-3" },
    });
    assert.equal(media.status, 206);
    assert.equal(media.raw.toString(), "rend");
    const locked = await request({
      path: `/api/media?pathname=${encodeURIComponent(output.payload.pathname)}`,
    });
    assert.equal(locked.status, 404);

    const changed = await request({
      method: "PATCH",
      path: `/api/projects/${id}/steps/${stepId}`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Ribs revised" }),
    });
    assert.equal(changed.payload.project.render.stale, true);
    const blockedPublish = await request({
      method: "POST",
      path: `/api/projects/${id}/publish`,
      headers: { Cookie: cookie },
    });
    assert.equal(blockedPublish.status, 409);

    const fresh = JSON.parse(readFileSync(storeFile, "utf8"));
    fresh[0].render.stale = false;
    fresh[0].render.status = "preview";
    writeFileSync(storeFile, JSON.stringify(fresh));
    const approved = await request({
      method: "POST",
      path: `/api/projects/${id}/publish`,
      headers: { Cookie: cookie },
    });
    assert.equal(approved.payload.project.render.status, "publishing");
    const publishJob = await request({
      method: "POST",
      path: "/api/worker",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${WORKER}` },
      body: JSON.stringify({ action: "claim" }),
    });
    assert.equal(publishJob.payload.job.kind, "publish");
    const published = await request({
      method: "POST",
      path: "/api/worker",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${WORKER}` },
      body: JSON.stringify({
        action: "report",
        kind: "publish",
        projectId: id,
        jobId: publishJob.payload.job.jobId,
        status: "published",
        youtubeVideoId: "mockabc123",
        youtubeMock: true,
      }),
    });
    assert.equal(published.payload.ok, true);
    const adminView = await request({ path: `/api/projects/${id}`, headers: { Cookie: cookie } });
    assert.equal(adminView.payload.project.youtubeMock, true);
    assert.equal(adminView.payload.project.youtubeUrl, "https://www.youtube.com/watch?v=mockabc123");
    const publicView = await request({
      method: "PATCH",
      path: `/api/projects/${id}`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ status: "public" }),
    });
    assert.equal(publicView.status, 200);
    const anon = await request({ path: `/api/projects/${id}` });
    assert.equal(anon.payload.project.youtubeVideoId, null);
    assert.equal(anon.payload.project.published, false);

    const deleted = await request({
      method: "DELETE",
      path: `/api/projects/${id}`,
      headers: { Cookie: cookie },
    });
    assert.equal(deleted.status, 200);
    const gone = await request({ path: `/api/projects/${id}`, headers: { Cookie: cookie } });
    assert.equal(gone.status, 404);
  });

  test("a preview render plays on the bench only while the project is Preview", async () => {
    const cookie = await loginCookie();
    const json = { "Content-Type": "application/json", Cookie: cookie };
    const worker = { "Content-Type": "application/json", Authorization: `Bearer ${WORKER}` };
    const created = await request({
      method: "POST",
      path: "/api/projects",
      headers: json,
      body: JSON.stringify({ title: "Teaser", status: "preview" }),
    });
    const id = created.payload.project.id;
    assert.equal(created.payload.project.previewRender.status, "idle");

    async function upload(role) {
      const ticket = await request({
        method: "POST",
        path: "/api/upload",
        headers: json,
        body: JSON.stringify({ projectId: id, role, filename: `${role}.mp4`, contentType: "video/mp4", size: 4 }),
      });
      await request({
        method: "PUT",
        path: "/api/local-upload",
        headers: { Authorization: `Bearer ${ticket.payload.token}`, "Content-Type": "video/mp4", "Content-Length": "4" },
        body: Buffer.from("clip"),
      });
      return { pathname: ticket.payload.pathname, filename: `${role}.mp4`, contentType: "video/mp4" };
    }

    await request({ method: "PATCH", path: `/api/projects/${id}`, headers: json, body: JSON.stringify({ intro: await upload("intro") }) });
    const first = await request({ method: "POST", path: `/api/projects/${id}/steps`, headers: json, body: JSON.stringify({ title: "Shown" }) });
    const second = await request({ method: "POST", path: `/api/projects/${id}/steps`, headers: json, body: JSON.stringify({ title: "Hidden" }) });
    const [shown, hidden, final] = second.payload.project.steps;
    assert.equal(shown.preview, false);
    assert.ok(first.payload.project.steps.length === 2);

    const noneMarked = await request({ method: "POST", path: `/api/projects/${id}/preview-render`, headers: { Cookie: cookie } });
    assert.equal(noneMarked.status, 400);
    assert.match(noneMarked.payload.error, /marked for preview/);

    await request({ method: "PATCH", path: `/api/projects/${id}/steps/${shown.id}`, headers: json, body: JSON.stringify({ video: await upload("step") }) });
    const marked = await request({ method: "PATCH", path: `/api/projects/${id}/steps/${shown.id}`, headers: json, body: JSON.stringify({ preview: true }) });
    assert.equal(marked.payload.project.steps[0].preview, true);
    const badFlag = await request({ method: "PATCH", path: `/api/projects/${id}/steps/${shown.id}`, headers: json, body: JSON.stringify({ preview: "yes" }) });
    assert.equal(badFlag.status, 400);
    const finalFlag = await request({ method: "PATCH", path: `/api/projects/${id}/steps/${final.id}`, headers: json, body: JSON.stringify({ preview: true }) });
    assert.equal(finalFlag.status, 400);

    // The final render still needs every step; the preview does not need the unmarked one.
    const finalRender = await request({ method: "POST", path: `/api/projects/${id}/render`, headers: { Cookie: cookie } });
    assert.equal(finalRender.status, 400);
    const anonQueue = await request({ method: "POST", path: `/api/projects/${id}/preview-render` });
    assert.equal(anonQueue.status, 401);
    const queued = await request({ method: "POST", path: `/api/projects/${id}/preview-render`, headers: { Cookie: cookie } });
    assert.equal(queued.status, 200, queued.raw.toString());
    assert.equal(queued.payload.project.previewRender.status, "queued");
    assert.equal(queued.payload.project.render.status, "idle");
    const twice = await request({ method: "POST", path: `/api/projects/${id}/preview-render`, headers: { Cookie: cookie } });
    assert.equal(twice.status, 409);

    const claim = await request({ method: "POST", path: "/api/worker", headers: worker, body: JSON.stringify({ action: "claim" }) });
    assert.equal(claim.payload.job.kind, "preview");
    assert.deepEqual(
      claim.payload.job.segments.map((segment) => segment.label),
      ["intro", "step-1-title", "step-1", "end-screen"],
    );
    assert.equal(JSON.stringify(claim.payload.job).includes(hidden.id), false);

    const output = await request({
      method: "PUT",
      path: `/api/worker-output?projectId=${id}&jobId=${claim.payload.job.jobId}`,
      headers: { Authorization: `Bearer ${WORKER}`, "Content-Type": "video/mp4" },
      body: Buffer.from("preview-bytes"),
    });
    assert.equal(output.status, 200, output.raw.toString());
    // The current worker reports a preview job the same way it reports a render.
    const reported = await request({
      method: "POST",
      path: "/api/worker",
      headers: worker,
      body: JSON.stringify({
        action: "report",
        kind: "preview",
        projectId: id,
        jobId: claim.payload.job.jobId,
        status: "preview",
        outputPathname: output.payload.pathname,
        log: "ok",
      }),
    });
    assert.equal(reported.status, 200, reported.raw.toString());
    assert.equal(reported.payload.ignored, false);

    const admin = await request({ path: `/api/projects/${id}`, headers: { Cookie: cookie } });
    assert.equal(admin.payload.project.previewRender.status, "done");
    assert.equal(admin.payload.project.previewRender.outputPathname, output.payload.pathname);
    assert.equal(admin.payload.project.render.outputPathname, null);

    const bench = await request({ path: "/api/bench" });
    assert.equal(bench.payload.projects[0].previewVideoPathname, output.payload.pathname);
    const played = await request({ path: `/api/media?pathname=${encodeURIComponent(output.payload.pathname)}` });
    assert.equal(played.status, 200);
    assert.equal(played.raw.toString(), "preview-bytes");
    const stepVideo = await request({ path: `/api/media?pathname=${encodeURIComponent(admin.payload.project.steps[0].video.pathname)}` });
    assert.equal(stepVideo.status, 404);

    // Approve & publish preview: the worker uploads it and adds it to the Preview playlist.
    const anonPublish = await request({ method: "POST", path: `/api/projects/${id}/preview-publish` });
    assert.equal(anonPublish.status, 401);
    const publishing = await request({ method: "POST", path: `/api/projects/${id}/preview-publish`, headers: { Cookie: cookie } });
    assert.equal(publishing.status, 200, publishing.raw.toString());
    assert.equal(publishing.payload.project.previewRender.status, "publishing");
    assert.equal(publishing.payload.project.render.status, "idle");
    const rerenderBlocked = await request({ method: "POST", path: `/api/projects/${id}/preview-render`, headers: { Cookie: cookie } });
    assert.equal(rerenderBlocked.status, 409);
    const publishClaim = await request({ method: "POST", path: "/api/worker", headers: worker, body: JSON.stringify({ action: "claim" }) });
    assert.equal(publishClaim.payload.job.kind, "preview-publish");
    assert.equal(publishClaim.payload.job.title, "Teaser (preview)");
    assert.equal(publishClaim.payload.job.outputPathname, output.payload.pathname);
    const noSecond = await request({ method: "POST", path: "/api/worker", headers: worker, body: JSON.stringify({ action: "claim" }) });
    assert.equal(noSecond.payload.job, null);
    const publishedReport = await request({
      method: "POST",
      path: "/api/worker",
      headers: worker,
      body: JSON.stringify({
        action: "report",
        kind: "preview-publish",
        projectId: id,
        jobId: publishClaim.payload.job.jobId,
        status: "published",
        youtubeVideoId: "prevvid123",
        youtubeMock: false,
        log: "Uploaded to YouTube.",
      }),
    });
    assert.equal(publishedReport.status, 200, publishedReport.raw.toString());
    const afterPublish = await request({ path: `/api/projects/${id}`, headers: { Cookie: cookie } });
    assert.equal(afterPublish.payload.project.previewRender.status, "published");
    assert.equal(afterPublish.payload.project.previewRender.youtubeUrl, "https://www.youtube.com/watch?v=prevvid123");
    assert.equal(afterPublish.payload.project.youtubeVideoId, null);
    const benchAfter = await request({ path: "/api/bench" });
    assert.equal(benchAfter.payload.projects[0].previewVideoPathname, output.payload.pathname);
    const again = await request({ method: "POST", path: `/api/projects/${id}/preview-publish`, headers: { Cookie: cookie } });
    assert.equal(again.status, 409);

    const unmarked = await request({ method: "PATCH", path: `/api/projects/${id}/steps/${shown.id}`, headers: json, body: JSON.stringify({ preview: false }) });
    assert.equal(unmarked.payload.project.previewRender.stale, true);

    const opened = await request({ method: "PATCH", path: `/api/projects/${id}`, headers: json, body: JSON.stringify({ status: "public" }) });
    assert.equal(opened.status, 200);
    const publicBench = await request({ path: "/api/bench" });
    assert.equal(publicBench.payload.projects[0].previewVideoPathname, undefined);
    const hiddenNow = await request({ path: `/api/media?pathname=${encodeURIComponent(output.payload.pathname)}` });
    assert.equal(hiddenNow.status, 404);
  });

  test("the four seeded projects open and save from the editor API", async () => {
    await seedBenchProjects(getStore());
    const cookie = await loginCookie();
    const ids = Object.values(BENCH_PROJECT_IDS);
    assert.equal(ids.length, 4);
    for (const id of ids) {
      const opened = await request({ path: `/api/projects/${id}`, headers: { Cookie: cookie } });
      assert.equal(opened.status, 200, opened.raw.toString());
      const project = editorProject(opened.payload.project);
      assert.equal(typeof project.title, "string");
      assert.equal(project.title.length > 0, true);
      assert.ok(Array.isArray(project.steps));
      assert.equal(project.render.status, "idle");
      assert.equal(project.status, "preview");
      const hidden = await request({ path: `/api/projects/${id}` });
      assert.equal(hidden.status, 404);
    }

    const lawn = BENCH_PROJECT_IDS["lawn-robot"];
    const saved = await request({
      method: "PATCH",
      path: `/api/projects/${lawn}`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        title: "Lawn robot mk2",
        description: "Deck still on the front.",
        status: "preview",
      }),
    });
    assert.equal(saved.status, 200, saved.raw.toString());
    assert.equal(saved.payload.project.description, "Deck still on the front.");
    assert.equal(saved.payload.project.cover.src, "/bench/lawn-robot.webp");
    assert.equal(editorProject(saved.payload.project).title, "Lawn robot mk2");

    const named = await request({ path: "/api/bench" });
    const namedCard = named.payload.projects.find((item) => item.id === lawn);
    assert.equal(namedCard.title, "Lawn robot mk2");
    assert.equal(namedCard.description, "Deck still on the front.");
    assert.equal(namedCard.image.src, "/bench/lawn-robot.webp");

    const ticket = await request({
      method: "POST",
      path: "/api/upload",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        projectId: lawn,
        role: "cover",
        filename: "lawn.png",
        contentType: "image/png",
        size: 8,
      }),
    });
    assert.equal(ticket.status, 200, ticket.raw.toString());
    const put = await request({
      method: "PUT",
      path: "/api/local-upload",
      headers: {
        Authorization: `Bearer ${ticket.payload.token}`,
        "Content-Type": "image/png",
        "Content-Length": "8",
      },
      body: Buffer.from("png-data"),
    });
    assert.equal(put.status, 200, put.raw.toString());
    const covered = await request({
      method: "PATCH",
      path: `/api/projects/${lawn}`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        cover: {
          pathname: ticket.payload.pathname,
          filename: "lawn.png",
          contentType: "image/png",
        },
      }),
    });
    assert.equal(covered.status, 200, covered.raw.toString());
    const bench = await request({ path: "/api/bench" });
    const card = bench.payload.projects.find((item) => item.id === lawn);
    assert.equal(card.title, "Lawn robot mk2");
    assert.equal(card.description, "Deck still on the front.");
    assert.equal(card.coverPathname, ticket.payload.pathname);
    assert.equal(card.image, undefined);

    const ekranoplan = BENCH_PROJECT_IDS.ekranoplan;
    const spaced = await request({
      path: `/api/projects/[...path]?path=${encodeURIComponent(`${ekranoplan} `)}`,
      headers: { Cookie: cookie },
    });
    assert.equal(spaced.status, 200, spaced.raw.toString());
    assert.equal(spaced.payload.project.id, ekranoplan);
    assert.equal(spaced.payload.project.title, "Ekranoplan");
  });

  test("the worker keeps polling when nothing is queued", async () => {
    const child = spawn(process.execPath, ["worker/index.mjs"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        SITE_URL: `http://127.0.0.1:${port}`,
        WORKER_TOKEN: WORKER,
        YOUTUBE_MOCK: "1",
        POLL_INTERVAL_MS: "400",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(child.exitCode, null, output);
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
  });

  test("the worker stops promptly while it waits for the next check", async () => {
    const env = {
      ...process.env,
      SITE_URL: `http://127.0.0.1:${port}`,
      WORKER_TOKEN: WORKER,
      YOUTUBE_MOCK: "1",
    };
    delete env.POLL_INTERVAL_MS;
    const child = spawn(process.execPath, ["worker/index.mjs"], {
      cwd: process.cwd(),
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const exited = new Promise((resolve) => child.once("exit", (code) => resolve(code)));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(child.exitCode, null);
    child.kill("SIGTERM");
    const code = await Promise.race([
      exited,
      new Promise((resolve) => setTimeout(() => resolve("still running"), 3000)),
    ]);
    if (code === "still running") child.kill("SIGKILL");
    assert.equal(code, 0);
  });

  test("client source does not mention worker or blob secrets", () => {
    const combined = readdirSync("src")
      .map((name) => readFileSync(join("src", name), "utf8"))
      .join("\n");
    assert.equal(combined.includes("WORKER_TOKEN"), false);
    assert.equal(combined.includes("BLOB_READ_WRITE_TOKEN"), false);
    assert.equal(combined.includes("YOUTUBE_REFRESH_TOKEN"), false);
    assert.equal(combined.includes("YOUTUBE_CLIENT_SECRET"), false);
  });
});
