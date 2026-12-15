import { open } from "node:fs/promises";
import { randomBytes } from "node:crypto";

const CHUNK = 8 * 1024 * 1024;

function required(name) {
  const value = (process.env[name] || "").trim();
  if (!value) throw new Error(`Set ${name} before publishing, or set YOUTUBE_MOCK=1 for a dry run.`);
  return value;
}

function privacy() {
  const value = (process.env.YOUTUBE_PRIVACY_STATUS || "public").trim().toLowerCase();
  if (value === "public" || value === "private" || value === "unlisted") return value;
  return "public";
}

export async function publishToYouTube({ filePath, title, description, size }) {
  if ((process.env.YOUTUBE_MOCK || "").trim() === "1") {
    return { videoId: `mock${randomBytes(4).toString("hex")}`, mock: true };
  }
  const clientId = required("YOUTUBE_CLIENT_ID");
  const clientSecret = required("YOUTUBE_CLIENT_SECRET");
  const refreshToken = required("YOUTUBE_REFRESH_TOKEN");
  const accessToken = await refreshAccessToken({ clientId, clientSecret, refreshToken });
  const uploadUrl = await startResumable({
    accessToken,
    title: String(title || "The Shop Notes").slice(0, 100),
    description: String(description || "From The Shop Notes.").slice(0, 5000),
    size,
  });
  const videoId = await uploadChunks(uploadUrl, filePath, size);
  return { videoId, mock: false };
}

async function refreshAccessToken({ clientId, clientSecret, refreshToken }) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    throw new Error("YouTube rejected the refresh token. Run npm run youtube-oauth again.");
  }
  return data.access_token;
}

async function startResumable({ accessToken, title, description, size }) {
  const response = await fetch(
    "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=utf-8",
        "X-Upload-Content-Type": "video/mp4",
        "X-Upload-Content-Length": String(size),
      },
      body: JSON.stringify({
        snippet: {
          title,
          description,
          categoryId: (process.env.YOUTUBE_CATEGORY_ID || "28").trim() || "28",
        },
        status: {
          privacyStatus: privacy(),
          selfDeclaredMadeForKids: false,
        },
      }),
    },
  );
  if (!response.ok) throw new Error(`YouTube did not start the upload (${response.status}).`);
  const location = response.headers.get("location");
  if (!location) throw new Error("YouTube did not return an upload URL.");
  return location;
}

async function uploadChunks(location, filePath, size) {
  const file = await open(filePath, "r");
  try {
    let offset = 0;
    while (offset < size) {
      const length = Math.min(CHUNK, size - offset);
      const buffer = Buffer.alloc(length);
      await file.read(buffer, 0, length, offset);
      const response = await fetch(location, {
        method: "PUT",
        headers: {
          "Content-Length": String(length),
          "Content-Type": "video/mp4",
          "Content-Range": `bytes ${offset}-${offset + length - 1}/${size}`,
        },
        body: buffer,
      });
      if (response.status === 308) {
        offset += length;
        continue;
      }
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.id) throw new Error(`YouTube upload failed (${response.status}).`);
      return data.id;
    }
  } finally {
    await file.close();
  }
  throw new Error("YouTube upload ended before the file was accepted.");
}
