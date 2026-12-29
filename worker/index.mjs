import { createReadStream, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { blobConfigured, putFile } from "../lib/blobs.js";
import { loadLocalEnv } from "../lib/env.js";
import { introOutputPath } from "../lib/intro.js";
import { renderOutputPath } from "../lib/projects.js";
import { renderEndScreen, renderIntroVideo } from "./intro.mjs";
import { renderSegments } from "./render.mjs";
import { publishToYouTube } from "./youtube.mjs";

loadLocalEnv();

const once = process.argv.includes("--once");
const HOUR_MS = 60 * 60 * 1000;
let stop = false;
let wake = null;
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    stop = true;
    wake?.();
  });
}

function siteUrl() {
  const value = (process.env.SITE_URL || "").trim().replace(/\/$/, "");
  if (!/^https?:\/\//.test(value)) {
    throw new Error("Set SITE_URL to the final canonical origin, for example https://www.theshopnotes.com.");
  }
  return value;
}

function workerToken() {
  const value = (process.env.WORKER_TOKEN || "").trim();
  if (value.length < 32) throw new Error("Set WORKER_TOKEN to at least 32 characters.");
  return value;
}

function noteRedirectedAuth(response) {
  if (response.status !== 401 || !response.redirected) return;
  console.error(
    "[render] 401 after a redirect. SITE_URL must be the final canonical origin (https://www.theshopnotes.com). A cross-origin redirect drops the Authorization header.",
  );
}

async function api(path, { method = "GET", body, headers = {} } = {}) {
  const response = await fetch(`${siteUrl()}${path}`, {
    method,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${workerToken()}`,
      ...headers,
    },
    body,
  });
  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text.slice(0, 300) };
    }
  }
  if (!response.ok) {
    noteRedirectedAuth(response);
    throw new Error(data.error || `Request failed (${response.status}).`);
  }
  return data;
}

const BENCH_COVER = /^\/bench\/[a-z0-9-]+\.webp$/;

async function saveBody(response, dest, label) {
  if (!response.ok || !response.body) {
    noteRedirectedAuth(response);
    throw new Error(`Could not download ${label} (${response.status}).`);
  }
  const { createWriteStream } = await import("node:fs");
  const { pipeline } = await import("node:stream/promises");
  await pipeline(Readable.fromWeb(response.body), createWriteStream(dest));
}

async function download(pathname, dest, label = "a source video") {
  const url = new URL("/api/media", siteUrl());
  url.searchParams.set("pathname", pathname);
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${workerToken()}` },
    redirect: "follow",
  });
  await saveBody(response, dest, label);
}

async function downloadCover(cover, dest) {
  if (cover?.pathname) {
    await download(cover.pathname, dest, "the cover image");
    return;
  }
  if (typeof cover?.src === "string" && BENCH_COVER.test(cover.src)) {
    const response = await fetch(new URL(cover.src, siteUrl()));
    await saveBody(response, dest, "the cover image");
    return;
  }
  throw new Error("This project has no cover image.");
}

async function uploadOutput(projectId, jobId, file, role = "render") {
  const pathname = role === "intro" ? introOutputPath(projectId, jobId) : renderOutputPath(projectId, jobId);
  if (blobConfigured()) {
    await putFile(pathname, file, "video/mp4");
    return pathname;
  }
  const url = new URL("/api/worker-output", siteUrl());
  url.searchParams.set("projectId", projectId);
  url.searchParams.set("jobId", jobId);
  if (role === "intro") url.searchParams.set("role", "intro");
  const response = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${workerToken()}`,
      "Content-Type": "video/mp4",
    },
    body: Readable.toWeb(createReadStream(file)),
    duplex: "half",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    noteRedirectedAuth(response);
    throw new Error(data.error || `Upload failed (${response.status}).`);
  }
  return data.pathname;
}

async function report(job, fields) {
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await api("/api/worker", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "report",
          kind: job.kind,
          projectId: job.projectId,
          jobId: job.jobId,
          ...fields,
        }),
      });
      return;
    } catch (error) {
      lastError = error;
      await sleep(1000);
    }
  }
  throw lastError;
}

async function runRender(job) {
  const work = await mkdtemp(join(process.env.WORK_DIR || tmpdir(), "shop-notes-"));
  try {
    const result = await renderSegments({
      segments: job.segments,
      workDir: work,
      resolveVideo: async (pathname, index) => {
        const dest = join(work, `source-${index}.bin`);
        await download(pathname, dest);
        return dest;
      },
      resolveEndScreen: () => renderEndScreen(),
      previewRibbon: job.kind === "preview",
    });
    const pathname = await uploadOutput(job.projectId, job.jobId, result.output);
    await report(job, { status: "preview", outputPathname: pathname, log: result.log });
    console.log(`[render] ${job.kind === "preview" ? "preview cut" : "render"} ready for ${job.projectId}`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function runIntro(job) {
  const work = await mkdtemp(join(process.env.WORK_DIR || tmpdir(), "shop-notes-"));
  try {
    const coverPath = join(work, "cover.bin");
    await downloadCover(job.cover, coverPath);
    const result = await renderIntroVideo({
      title: job.title,
      coverImage: coverPath,
      workDir: work,
    });
    const pathname = await uploadOutput(job.projectId, job.jobId, result.output, "intro");
    await report(job, { status: "done", outputPathname: pathname, log: result.log });
    console.log(`[render] intro ready for ${job.projectId}`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

// Previews go into a YouTube playlist only when YOUTUBE_PREVIEW_PLAYLIST names one.
// That needs a refresh token with the youtube scope (npm run youtube-oauth).
function previewPlaylist() {
  return (process.env.YOUTUBE_PREVIEW_PLAYLIST || "").trim();
}

async function runPublish(job) {
  const work = await mkdtemp(join(process.env.WORK_DIR || tmpdir(), "shop-notes-"));
  try {
    const file = join(work, "final.mp4");
    await download(job.outputPathname, file);
    const published = await publishToYouTube({
      filePath: file,
      title: job.title,
      description: job.description || "From The Shop Notes.",
      size: statSync(file).size,
      playlist: job.kind === "preview-publish" ? previewPlaylist() : "",
    });
    const notes = [published.mock ? "Dry run completed." : "Uploaded to YouTube."];
    if (published.playlistId) notes.push(`Added to the "${previewPlaylist()}" playlist.`);
    if (published.warning) notes.push(published.warning);
    await report(job, {
      status: "published",
      youtubeVideoId: published.videoId,
      youtubeMock: published.mock,
      warning: published.warning || "",
      log: notes.join("\n"),
    });
    if (published.warning) console.error(`[render] ${published.warning}`);
    console.log(`[render] published ${job.kind === "preview-publish" ? "preview " : ""}${job.projectId}${published.mock ? " (mock)" : ""}`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function tick() {
  const { job } = await api("/api/worker", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "claim" }),
  });
  if (!job) return false;
  console.log(`[render] claimed ${job.kind} for ${job.projectId}`);
  try {
    if (job.kind === "publish" || job.kind === "preview-publish") await runPublish(job);
    else if (job.kind === "intro") await runIntro(job);
    else await runRender(job); // "render" and "preview" both render their segments
  } catch (error) {
    const message = error instanceof Error ? error.message : "The job failed.";
    console.error(`[render] ${message.split("\n")[0]}`);
    await report(job, { status: "failed", error: message.split("\n")[0], log: message.slice(-8000) }).catch(
      (reportError) => {
        console.error(`[render] could not report the failure: ${reportError.message}`);
      },
    );
  }
  return true;
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

// The wait between checks can be an hour, so a stop signal has to end it early.
function idle(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });
}

async function main() {
  const origin = siteUrl();
  workerToken();
  console.log(`[render] polling ${origin}`);
  do {
    const worked = await tick();
    if (once) return;
    if (stop) return;
    await idle(worked ? 500 : Number(process.env.POLL_INTERVAL_MS || HOUR_MS));
  } while (!stop);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
