import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hashPassword } from "../lib/password.js";
import { probe } from "../worker/render.mjs";

const PASSWORD = "correct horse battery staple";
const SECRET = "pipeline-session-secret-long-enough";
const WORKER = "pipeline-worker-token-long-enough-ok";

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function request(port, { method = "GET", path = "/", headers = {}, body }) {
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

function makeClip(file, { size, rate, audio }) {
  const args = ["-y", "-f", "lavfi", "-i", `testsrc=size=${size}:rate=${rate}:duration=1`];
  if (audio) {
    args.push(
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=${audio === "mono" ? 880 : 440}:sample_rate=${audio === "mono" ? 44100 : 22050}:duration=1`,
    );
  }
  args.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-t", "1");
  if (audio) args.push("-c:a", "aac", "-ac", audio === "mono" ? "1" : "2", "-shortest");
  else args.push("-an");
  args.push(file);
  const result = spawnSync("ffmpeg", args, { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

async function upload(port, cookie, projectId, role, bytes) {
  const ticket = await request(port, {
    method: "POST",
    path: "/api/upload",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      projectId,
      role,
      filename: `${role}.mp4`,
      contentType: "video/mp4",
      size: bytes.length,
    }),
  });
  assert.equal(ticket.status, 200, ticket.raw.toString());
  const put = await request(port, {
    method: "PUT",
    path: "/api/local-upload",
    headers: {
      Authorization: `Bearer ${ticket.payload.token}`,
      "Content-Type": "video/mp4",
      "Content-Length": String(bytes.length),
    },
    body: bytes,
  });
  assert.equal(put.status, 200, put.raw.toString());
  return {
    pathname: ticket.payload.pathname,
    filename: `${role}.mp4`,
    contentType: "video/mp4",
    size: bytes.length,
  };
}

test("worker renders a mixed project and a mock publish can be previewed", { timeout: 180000 }, async (t) => {
  const ffmpeg = spawnSync("ffmpeg", ["-version"], { encoding: "utf8" });
  if (ffmpeg.status !== 0) {
    t.skip("ffmpeg is not installed");
    return;
  }

  const passwordHash = await hashPassword(PASSWORD);
  const root = mkdtempSync(join(tmpdir(), "shop-notes-pipeline-"));
  const clips = join(root, "clips");
  mkdirSync(clips, { recursive: true });
  makeClip(join(clips, "intro.mp4"), { size: "320x240", rate: 15, audio: "stereo" });
  makeClip(join(clips, "step.mp4"), { size: "640x360", rate: 24, audio: null });
  makeClip(join(clips, "ending.mp4"), { size: "128x96", rate: 10, audio: "mono" });

  const port = await freePort();
  const env = {
    ...process.env,
    ADMIN_USERNAME: "admin",
    ADMIN_PASSWORD_HASH: passwordHash,
    SESSION_SECRET: SECRET,
    WORKER_TOKEN: WORKER,
    DATA_DIR: join(root, "data"),
    LOCAL_BLOB_DIR: join(root, "blobs"),
    PASSWORD_STORE_FILE: join(root, "admin-password.json"),
    DATABASE_URL: "",
    POSTGRES_URL: "",
    BLOB_READ_WRITE_TOKEN: "",
    BLOB_STORE_ID: "",
    VERCEL: "",
    VERCEL_ENV: "",
    YOUTUBE_MOCK: "1",
    TITLE_CARD_SECONDS: "1",
    FFMPEG_PRESET: "ultrafast",
    SITE_URL: `http://127.0.0.1:${port}`,
  };
  delete env.YOUTUBE_CLIENT_ID;
  delete env.YOUTUBE_CLIENT_SECRET;
  delete env.YOUTUBE_REFRESH_TOKEN;

  const viteBin = join(process.cwd(), "node_modules/vite/bin/vite.js");
  const dev = spawn(process.execPath, [viteBin, "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    cwd: process.cwd(),
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let devLog = "";
  dev.stdout.on("data", (chunk) => {
    devLog += chunk;
  });
  dev.stderr.on("data", (chunk) => {
    devLog += chunk;
  });
  t.after(() => {
    dev.kill("SIGTERM");
    rmSync(root, { recursive: true, force: true });
  });

  const started = Date.now();
  let ready = false;
  while (Date.now() - started < 20000) {
    if (dev.exitCode != null) break;
    try {
      const ping = await request(port, { path: "/api/session" });
      if (ping.status === 200) {
        ready = true;
        break;
      }
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  assert.equal(ready, true, devLog);

  const signedIn = await request(port, {
    method: "POST",
    path: "/api/login",
    headers: { "Content-Type": "application/json", "X-Real-Ip": "203.0.113.77" },
    body: JSON.stringify({ username: "admin", password: PASSWORD }),
  });
  assert.equal(signedIn.status, 200, signedIn.raw.toString());
  const cookie = (Array.isArray(signedIn.headers["set-cookie"])
    ? signedIn.headers["set-cookie"][0]
    : signedIn.headers["set-cookie"]
  ).split(";")[0];

  const created = await request(port, {
    method: "POST",
    path: "/api/projects",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      title: "Bench test",
      description: "A short cut.",
      status: "public",
    }),
  });
  assert.equal(created.status, 201, created.raw.toString());
  const id = created.payload.project.id;
  const added = await request(port, {
    method: "POST",
    path: `/api/projects/${id}/steps`,
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ title: "Ribs", subtitle: "Balsa" }),
  });
  const stepId = added.payload.project.steps[0].id;
  const intro = await upload(port, cookie, id, "intro", readFileSync(join(clips, "intro.mp4")));
  const step = await upload(port, cookie, id, "step", readFileSync(join(clips, "step.mp4")));
  const ending = await upload(port, cookie, id, "ending", readFileSync(join(clips, "ending.mp4")));
  const attached = await request(port, {
    method: "PATCH",
    path: `/api/projects/${id}`,
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ intro, ending }),
  });
  assert.equal(attached.status, 200, attached.raw.toString());
  await request(port, {
    method: "PATCH",
    path: `/api/projects/${id}/steps/${stepId}`,
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ video: step }),
  });
  const queued = await request(port, {
    method: "POST",
    path: `/api/projects/${id}/render`,
    headers: { Cookie: cookie },
  });
  assert.equal(queued.payload.project.render.status, "queued");

  const worker = spawnSync(process.execPath, ["worker/index.mjs", "--once"], {
    cwd: process.cwd(),
    env,
    encoding: "utf8",
    timeout: 120000,
  });
  assert.equal(worker.status, 0, `${worker.stdout}\n${worker.stderr}`);
  const preview = await request(port, { path: `/api/projects/${id}`, headers: { Cookie: cookie } });
  assert.equal(preview.payload.project.render.status, "preview", `${worker.stdout}\n${worker.stderr}`);
  const media = await request(port, {
    path: `/api/media?pathname=${encodeURIComponent(preview.payload.project.render.outputPathname)}`,
    headers: { Cookie: cookie },
  });
  assert.equal(media.status, 200);
  const outfile = join(root, "preview.mp4");
  writeFileSync(outfile, media.raw);
  const info = await probe(outfile);
  const video = info.streams.find((stream) => stream.codec_type === "video");
  const audio = info.streams.find((stream) => stream.codec_type === "audio");
  assert.equal(video.width, 1920);
  assert.equal(video.height, 1080);
  assert.match(video.r_frame_rate, /^30\//);
  assert.equal(Number(audio.sample_rate), 48000);
  assert.equal(audio.channels, 2);
  const duration = Number(info.format.duration);
  assert.ok(duration > 6.2 && duration < 8.8, `duration ${duration}`);

  const approved = await request(port, {
    method: "POST",
    path: `/api/projects/${id}/publish`,
    headers: { Cookie: cookie },
  });
  assert.equal(approved.payload.project.render.status, "publishing");
  const publisher = spawnSync(process.execPath, ["worker/index.mjs", "--once"], {
    cwd: process.cwd(),
    env,
    encoding: "utf8",
    timeout: 60000,
  });
  assert.equal(publisher.status, 0, `${publisher.stdout}\n${publisher.stderr}`);
  const done = await request(port, { path: `/api/projects/${id}`, headers: { Cookie: cookie } });
  assert.equal(done.payload.project.render.status, "published");
  assert.equal(done.payload.project.youtubeMock, true);
  assert.match(done.payload.project.youtubeVideoId, /^mock[a-f0-9]+$/);
  const anon = await request(port, { path: `/api/projects/${id}` });
  assert.equal(anon.status, 200);
  assert.equal(anon.payload.project.published, false);
  assert.equal(anon.payload.project.steps[0].title, "Ribs");
});
