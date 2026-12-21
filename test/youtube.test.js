import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { publishToYouTube } from "../worker/youtube.mjs";

function fakeYouTube({ playlists = [], insertStatus = 200 } = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const href = String(url);
    const method = init.method || "GET";
    calls.push({ method, href, body: init.body && typeof init.body === "string" ? JSON.parse(init.body) : null });
    const json = (status, data, headers = {}) =>
      new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...headers } });
    if (href.startsWith("https://oauth2.googleapis.com/token")) return json(200, { access_token: "token" });
    if (href.includes("/upload/youtube/v3/videos")) return json(200, {}, { Location: "https://upload.example/session" });
    if (href === "https://upload.example/session") return json(200, { id: "vid123" });
    if (href.includes("/youtube/v3/playlists?") && method === "GET") return json(200, { items: playlists });
    if (href.includes("/youtube/v3/playlists?") && method === "POST") return json(200, { id: "newlist" });
    if (href.includes("/youtube/v3/playlistItems")) return json(insertStatus, insertStatus === 200 ? { id: "item" } : {});
    return json(404, {});
  };
  return { fetch, calls };
}

function withEnv(t, fake) {
  const saved = { fetch: globalThis.fetch, env: { ...process.env } };
  globalThis.fetch = fake.fetch;
  Object.assign(process.env, {
    YOUTUBE_CLIENT_ID: "id",
    YOUTUBE_CLIENT_SECRET: "secret",
    YOUTUBE_REFRESH_TOKEN: "refresh",
    YOUTUBE_PRIVACY_STATUS: "unlisted",
  });
  delete process.env.YOUTUBE_MOCK;
  const dir = mkdtempSync(join(tmpdir(), "shop-notes-yt-"));
  const file = join(dir, "preview.mp4");
  writeFileSync(file, "video");
  t.after(() => {
    globalThis.fetch = saved.fetch;
    process.env = saved.env;
    rmSync(dir, { recursive: true, force: true });
  });
  return file;
}

test("a preview upload is added to the existing Preview playlist", async (t) => {
  const fake = fakeYouTube({ playlists: [{ id: "list1", snippet: { title: "preview" } }] });
  const file = withEnv(t, fake);
  const result = await publishToYouTube({ filePath: file, title: "Hull (preview)", size: 5, playlist: "Preview" });
  assert.deepEqual(result, { videoId: "vid123", mock: false, playlistId: "list1", warning: "" });
  const insert = fake.calls.find((call) => call.href.includes("playlistItems"));
  assert.deepEqual(insert.body.snippet, { playlistId: "list1", resourceId: { kind: "youtube#video", videoId: "vid123" } });
  assert.equal(fake.calls.some((call) => call.method === "POST" && call.href.includes("/playlists?")), false);
});

test("the Preview playlist is created when the channel has none", async (t) => {
  const fake = fakeYouTube({ playlists: [{ id: "other", snippet: { title: "Builds" } }] });
  const file = withEnv(t, fake);
  const result = await publishToYouTube({ filePath: file, title: "Hull", size: 5, playlist: "Preview" });
  assert.equal(result.playlistId, "newlist");
  const created = fake.calls.find((call) => call.method === "POST" && call.href.includes("/playlists?"));
  assert.equal(created.body.snippet.title, "Preview");
  assert.equal(created.body.status.privacyStatus, "unlisted");
});

test("a refused playlist step keeps the upload and explains how to fix it", async (t) => {
  const fake = fakeYouTube({ playlists: [{ id: "list1", snippet: { title: "Preview" } }], insertStatus: 403 });
  const file = withEnv(t, fake);
  const result = await publishToYouTube({ filePath: file, title: "Hull", size: 5, playlist: "Preview" });
  assert.equal(result.videoId, "vid123");
  assert.equal(result.playlistId, null);
  assert.match(result.warning, /youtube-oauth/);
});

test("a final upload without a playlist makes no playlist calls", async (t) => {
  const fake = fakeYouTube();
  const file = withEnv(t, fake);
  const result = await publishToYouTube({ filePath: file, title: "Hull", size: 5 });
  assert.equal(result.videoId, "vid123");
  assert.equal(fake.calls.some((call) => call.href.includes("playlist")), false);
});
