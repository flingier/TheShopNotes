import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import login from "../api/login.js";
import { BENCH_PROJECT_IDS, seedBenchProjects } from "../lib/bench-seed.js";
import { INTRO_SPEC, introCoverRef, introOutputPath, introTitleFontSize, introTitleText } from "../lib/intro.js";
import { handleMedia } from "../lib/media-http.js";
import { handleProjects } from "../lib/project-http.js";
import { hashPassword } from "../lib/password.js";
import { projectRequestParts } from "../lib/query.js";
import { createFileStore, getStore, setStoreForTests } from "../lib/store.js";
import { handleLocalUpload, handleUploadRoute, handleWorkerOutput } from "../lib/upload-http.js";
import { handleWorker } from "../lib/worker-http.js";
import { probe } from "../worker/render.mjs";
import { renderIntroVideo } from "../worker/intro.mjs";

const PASSWORD = "correct horse battery staple";
const SECRET = "intro-session-secret-should-be-long";
const WORKER = "intro-worker-token-should-be-long-ok";
const LAWN = BENCH_PROJECT_IDS["lawn-robot"];

let passwordHash;
let server;
let port;
let root;

function request({ method = "GET", path = "/", headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        const type = String(res.headers["content-type"] || "");
        let payload = null;
        if (type.includes("json") && raw.length) payload = JSON.parse(raw.toString("utf8"));
        resolve({ status: res.statusCode, headers: res.headers, payload, raw });
      });
    });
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
    headers: { "Content-Type": "application/json", "X-Real-Ip": "203.0.113.44" },
    body: JSON.stringify({ username: "admin", password: PASSWORD }),
  });
  assert.equal(signedIn.status, 200, signedIn.raw.toString());
  const setCookie = signedIn.headers["set-cookie"];
  const line = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return line.split(";")[0];
}

function workerHeaders() {
  return { "Content-Type": "application/json", Authorization: `Bearer ${WORKER}` };
}

async function uploadClip(cookie, projectId, role) {
  const ticket = await request({
    method: "POST",
    path: "/api/upload",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      projectId,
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

describe("intro video", { concurrency: false }, () => {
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
    root = mkdtempSync(join(tmpdir(), "shop-notes-intro-"));
    setStoreForTests(createFileStore(join(root, "projects.json")));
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

  test("the template is five seconds and the ending title is condensed caps", () => {
    assert.equal(
      INTRO_SPEC.openingSeconds + INTRO_SPEC.endingSeconds - INTRO_SPEC.fadeSeconds,
      INTRO_SPEC.duration,
    );
    assert.equal(INTRO_SPEC.width, 1920);
    assert.equal(INTRO_SPEC.height, 1080);
    assert.equal(INTRO_SPEC.fps, 30);
    assert.equal(introTitleText("  Lawn   robot "), "LAWN ROBOT");
    assert.equal(introTitleFontSize("Lawn robot"), 108);
    assert.equal(introTitleFontSize("High-pivot mountain bike"), 92);
    assert.equal(introTitleFontSize("High-pivot mountain bike frame"), 78);
    assert.equal(introCoverRef({ src: "/bench/lawn-robot.webp", width: 1280, height: 720 })?.src, "/bench/lawn-robot.webp");
    assert.equal(introCoverRef({ src: "https://example.com/bench/lawn-robot.webp" }), null);
    assert.deepEqual(introCoverRef({ pathname: `projects/${LAWN}/cover/drawing.webp` }), {
      pathname: `projects/${LAWN}/cover/drawing.webp`,
    });
    const editor = readFileSync("src/ProjectEditor.jsx", "utf8");
    assert.match(editor, /id="generate-intro"/);
    assert.match(editor, /Generate intro video/);
    assert.match(editor, /id="intro-status"/);
    assert.match(editor, /id="intro-preview"/);
    assert.match(editor, /\/api\/projects\/\$\{id\}\/intro/);
    assert.match(readFileSync("worker/index.mjs", "utf8"), /job\.kind === "intro"/);
    assert.match(readFileSync("worker/Dockerfile", "utf8"), /public\/logo\.jpg/);
    assert.match(readFileSync("README.md", "utf8"), /Barlow Condensed/);
    assert.match(readFileSync("README.md", "utf8"), /fonts-dejavu-core/);
  });

  test("only an admin can queue an intro, and a finished job replaces the intro video", async () => {
    const cookie = await loginCookie();
    const created = await request({
      method: "POST",
      path: "/api/projects",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Bare hull", description: "" }),
    });
    const bare = created.payload.project.id;
    const missingCover = await request({
      method: "POST",
      path: `/api/projects/${bare}/intro`,
      headers: { Cookie: cookie },
    });
    assert.equal(missingCover.status, 400);
    assert.match(missingCover.payload.error, /cover image/);

    await seedBenchProjects(getStore());
    const anonymous = await request({ method: "POST", path: `/api/projects/${LAWN}/intro` });
    assert.equal(anonymous.status, 401);
    const asWorker = await request({
      method: "POST",
      path: `/api/projects/${LAWN}/intro`,
      headers: { Authorization: `Bearer ${WORKER}` },
    });
    assert.equal(asWorker.status, 401);

    const queued = await request({
      method: "POST",
      path: `/api/projects/${LAWN}/intro`,
      headers: { Cookie: cookie },
    });
    assert.equal(queued.status, 200, queued.raw.toString());
    assert.equal(queued.payload.project.introJob.status, "queued");
    assert.equal(queued.payload.project.intro, null);
    const again = await request({
      method: "POST",
      path: `/api/projects/${LAWN}/intro`,
      headers: { Cookie: cookie },
    });
    assert.equal(again.status, 409);

    const claim = await request({
      method: "POST",
      path: "/api/worker",
      headers: workerHeaders(),
      body: JSON.stringify({ action: "claim" }),
    });
    assert.equal(claim.payload.job.kind, "intro");
    assert.equal(claim.payload.job.projectId, LAWN);
    assert.equal(claim.payload.job.title, "Lawn robot");
    assert.deepEqual(claim.payload.job.cover, { src: "/bench/lawn-robot.webp" });
    assert.equal(claim.payload.job.segments, undefined);
    const busy = await request({
      method: "POST",
      path: "/api/worker",
      headers: workerHeaders(),
      body: JSON.stringify({ action: "claim" }),
    });
    assert.equal(busy.payload.job, null);

    const badStatus = await request({
      method: "POST",
      path: "/api/worker",
      headers: workerHeaders(),
      body: JSON.stringify({
        action: "report",
        kind: "intro",
        projectId: LAWN,
        jobId: claim.payload.job.jobId,
        status: "preview",
      }),
    });
    assert.equal(badStatus.status, 400);

    const output = await request({
      method: "PUT",
      path: `/api/worker-output?projectId=${LAWN}&jobId=${claim.payload.job.jobId}&role=intro`,
      headers: { Authorization: `Bearer ${WORKER}`, "Content-Type": "video/mp4" },
      body: Buffer.from("intro-bytes"),
    });
    assert.equal(output.status, 200, output.raw.toString());
    assert.equal(output.payload.pathname, introOutputPath(LAWN, claim.payload.job.jobId));
    const reported = await request({
      method: "POST",
      path: "/api/worker",
      headers: workerHeaders(),
      body: JSON.stringify({
        action: "report",
        kind: "intro",
        projectId: LAWN,
        jobId: claim.payload.job.jobId,
        status: "done",
        outputPathname: output.payload.pathname,
        log: "opening\nending",
      }),
    });
    assert.equal(reported.status, 200, reported.raw.toString());
    assert.equal(reported.payload.ok, true);
    const finished = await request({ path: `/api/projects/${LAWN}`, headers: { Cookie: cookie } });
    assert.equal(finished.payload.project.introJob.status, "done");
    assert.equal(finished.payload.project.intro.pathname, output.payload.pathname);
    assert.equal(finished.payload.project.intro.filename, "intro.mp4");
    const preview = await request({
      path: `/api/media?pathname=${encodeURIComponent(output.payload.pathname)}`,
      headers: { Cookie: cookie },
    });
    assert.equal(preview.status, 200);
    assert.equal(preview.raw.toString(), "intro-bytes");
    const hidden = await request({
      path: `/api/media?pathname=${encodeURIComponent(output.payload.pathname)}`,
    });
    assert.equal(hidden.status, 404);

    const repeat = await request({
      method: "POST",
      path: "/api/worker",
      headers: workerHeaders(),
      body: JSON.stringify({
        action: "report",
        kind: "intro",
        projectId: LAWN,
        jobId: claim.payload.job.jobId,
        status: "done",
        outputPathname: output.payload.pathname,
      }),
    });
    assert.equal(repeat.payload.ignored, true);

    const renamed = await request({
      method: "PATCH",
      path: `/api/projects/${LAWN}`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Lawn robot mk2" }),
    });
    assert.equal(renamed.payload.project.introJob.stale, true);
    assert.equal(renamed.payload.project.introJob.status, "done");

    const regenerated = await request({
      method: "POST",
      path: `/api/projects/${LAWN}/intro`,
      headers: { Cookie: cookie },
    });
    assert.equal(regenerated.status, 200, regenerated.raw.toString());
    assert.equal(regenerated.payload.project.introJob.status, "queued");
    assert.equal(regenerated.payload.project.introJob.stale, false);
    const nextJob = await request({
      method: "POST",
      path: "/api/worker",
      headers: workerHeaders(),
      body: JSON.stringify({ action: "claim" }),
    });
    assert.equal(nextJob.payload.job.kind, "intro");
    assert.equal(nextJob.payload.job.title, "Lawn robot mk2");
    assert.notEqual(nextJob.payload.job.jobId, claim.payload.job.jobId);
    const replacement = await request({
      method: "PUT",
      path: `/api/worker-output?projectId=${LAWN}&jobId=${nextJob.payload.job.jobId}&role=intro`,
      headers: { Authorization: `Bearer ${WORKER}`, "Content-Type": "video/mp4" },
      body: Buffer.from("new-intro"),
    });
    assert.equal(replacement.status, 200, replacement.raw.toString());
    const replaced = await request({
      method: "POST",
      path: "/api/worker",
      headers: workerHeaders(),
      body: JSON.stringify({
        action: "report",
        kind: "intro",
        projectId: LAWN,
        jobId: nextJob.payload.job.jobId,
        status: "done",
        outputPathname: replacement.payload.pathname,
      }),
    });
    assert.equal(replaced.status, 200, replaced.raw.toString());
    const after = await request({ path: `/api/projects/${LAWN}`, headers: { Cookie: cookie } });
    assert.equal(after.payload.project.intro.pathname, replacement.payload.pathname);
    const fresh = await request({
      path: `/api/media?pathname=${encodeURIComponent(replacement.payload.pathname)}`,
      headers: { Cookie: cookie },
    });
    assert.equal(fresh.raw.toString(), "new-intro");
    const gone = await request({
      path: `/api/media?pathname=${encodeURIComponent(output.payload.pathname)}`,
      headers: { Cookie: cookie },
    });
    assert.equal(gone.status, 404);
    assert.equal(existsSync(join(process.env.LOCAL_BLOB_DIR, output.payload.pathname)), false);

    const opened = await request({
      method: "PATCH",
      path: `/api/projects/${LAWN}`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ status: "public" }),
    });
    assert.equal(opened.status, 200);
    const anon = await request({ path: `/api/projects/${LAWN}` });
    assert.equal(anon.payload.project.intro, undefined);
    assert.equal(anon.payload.project.introJob, undefined);
  });

  test("an intro job waits behind an older final render, then claims on its own", async () => {
    const cookie = await loginCookie();
    const created = await request({
      method: "POST",
      path: "/api/projects",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Floats", description: "A hull" }),
    });
    const id = created.payload.project.id;
    const intro = await uploadClip(cookie, id, "intro");
    const ending = await uploadClip(cookie, id, "ending");
    const step = await request({
      method: "POST",
      path: `/api/projects/${id}/steps`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Ribs", subtitle: "" }),
    });
    const stepId = step.payload.project.steps[0].id;
    const video = await uploadClip(cookie, id, "step");
    const coverTicket = await request({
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
    assert.equal(coverTicket.status, 200, coverTicket.raw.toString());
    const put = await request({
      method: "PUT",
      path: "/api/local-upload",
      headers: {
        Authorization: `Bearer ${coverTicket.payload.token}`,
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
        intro,
        ending,
        cover: {
          pathname: coverTicket.payload.pathname,
          filename: "cover.png",
          contentType: "image/png",
        },
      }),
    });
    assert.equal(saved.status, 200, saved.raw.toString());
    const withStep = await request({
      method: "PATCH",
      path: `/api/projects/${id}/steps/${stepId}`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ video }),
    });
    assert.equal(withStep.status, 200, withStep.raw.toString());

    const render = await request({
      method: "POST",
      path: `/api/projects/${id}/render`,
      headers: { Cookie: cookie },
    });
    assert.equal(render.status, 200, render.raw.toString());
    const introJob = await request({
      method: "POST",
      path: `/api/projects/${id}/intro`,
      headers: { Cookie: cookie },
    });
    assert.equal(introJob.status, 200, introJob.raw.toString());

    const first = await request({
      method: "POST",
      path: "/api/worker",
      headers: workerHeaders(),
      body: JSON.stringify({ action: "claim" }),
    });
    assert.equal(first.payload.job.kind, "render");
    const second = await request({
      method: "POST",
      path: "/api/worker",
      headers: workerHeaders(),
      body: JSON.stringify({ action: "claim" }),
    });
    assert.equal(second.payload.job.kind, "intro");
    assert.equal(second.payload.job.title, "Floats");
    assert.equal(second.payload.job.cover.pathname, coverTicket.payload.pathname);
  });
});

test("ffmpeg renders a 1920x1080 silent intro and reuses the opening", { timeout: 120000 }, async (t) => {
  const ffmpeg = spawnSync("ffmpeg", ["-version"], { encoding: "utf8" });
  if (ffmpeg.status !== 0) {
    t.skip("ffmpeg is not installed");
    return;
  }
  const root = mkdtempSync(join(tmpdir(), "shop-notes-intro-render-"));
  try {
    const cacheDir = join(root, "cache");
    const lawn = join(process.cwd(), "public/bench/lawn-robot.webp");
    const jet = join(process.cwd(), "public/bench/jetboard.webp");
    const first = await renderIntroVideo({
      title: "Lawn robot",
      coverImage: lawn,
      workDir: join(root, "lawn"),
      cacheDir,
    });
    const openingHash = createHash("sha256").update(readFileSync(first.opening)).digest("hex");
    const second = await renderIntroVideo({
      title: "Jetboard",
      coverImage: jet,
      workDir: join(root, "jet"),
      cacheDir,
    });
    assert.equal(second.opening, first.opening);
    assert.equal(createHash("sha256").update(readFileSync(first.opening)).digest("hex"), openingHash);
    const firstHash = createHash("sha256").update(readFileSync(first.output)).digest("hex");
    const secondHash = createHash("sha256").update(readFileSync(second.output)).digest("hex");
    assert.notEqual(firstHash, secondHash);

    const info = await probe(first.output);
    const video = info.streams.find((stream) => stream.codec_type === "video");
    const duration = Number(info.format.duration);
    assert.equal(video.codec_name, "h264");
    assert.equal(video.width, 1920);
    assert.equal(video.height, 1080);
    assert.equal(video.r_frame_rate, "30/1");
    assert.equal(info.streams.some((stream) => stream.codec_type === "audio"), false);
    assert.ok(Math.abs(duration - 5) < 0.08, `duration ${duration}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
