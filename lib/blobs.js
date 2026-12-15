import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { httpError } from "./http.js";
import { assertPathname } from "./paths.js";

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;
export const MAX_OUTPUT_BYTES = 4 * 1024 * 1024 * 1024;

export function blobAccess() {
  const value = (process.env.BLOB_ACCESS || "public").trim().toLowerCase();
  if (value !== "public" && value !== "private") {
    throw httpError(500, "Blob storage is not configured.", { expose: true });
  }
  return value;
}

export function blobConfigured() {
  if ((process.env.BLOB_READ_WRITE_TOKEN || "").trim()) return true;
  if (process.env.VERCEL && (process.env.BLOB_STORE_ID || "").trim()) return true;
  return false;
}

export function localBlobRoot() {
  const explicit = (process.env.LOCAL_BLOB_DIR || "").trim();
  if (explicit) return resolve(explicit);
  const data = (process.env.DATA_DIR || "").trim() || join(process.cwd(), ".data");
  return resolve(data, "blobs");
}

export function resolveLocalBlob(pathname) {
  assertPathname(pathname);
  const root = localBlobRoot();
  const full = resolve(root, pathname);
  if (full !== root && !full.startsWith(root + sep)) {
    throw httpError(400, "That upload path is not valid.");
  }
  return full;
}

export async function writeLocalStream(pathname, source, maxBytes) {
  const full = resolveLocalBlob(pathname);
  await mkdir(dirname(full), { recursive: true });
  const partial = `${full}.partial`;
  let size = 0;
  const writable = createWriteStream(partial);
  try {
    for await (const chunk of source) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      if (size > maxBytes) throw httpError(413, "That video is too large.");
      if (!writable.write(buf)) {
        await new Promise((done, reject) => {
          writable.once("drain", done);
          writable.once("error", reject);
        });
      }
    }
    await new Promise((done, reject) => {
      writable.on("error", reject);
      writable.end(done);
    });
    if (size <= 0) throw httpError(400, "That video was empty.");
    await rename(partial, full);
    return { pathname, size };
  } catch (error) {
    writable.destroy();
    await rm(partial, { force: true });
    throw error;
  }
}

export async function localBlobStat(pathname) {
  try {
    const info = await stat(resolveLocalBlob(pathname));
    if (!info.isFile() || info.size <= 0) return null;
    return { size: info.size };
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function blobApi() {
  return import("@vercel/blob");
}

export async function blobHead(pathname) {
  const { head } = await blobApi();
  try {
    return await head(pathname);
  } catch (error) {
    if (error?.name === "BlobNotFoundError") return null;
    throw error;
  }
}

export async function assertStored(pathname) {
  assertPathname(pathname);
  if (blobConfigured()) {
    const meta = await blobHead(pathname);
    if (!meta || !meta.size) throw httpError(400, "That upload was not found.");
    return { size: meta.size, contentType: meta.contentType || "" };
  }
  const info = await localBlobStat(pathname);
  if (!info) throw httpError(400, "That upload was not found.");
  return { size: info.size, contentType: "" };
}

export async function deleteStored(pathname) {
  if (!pathname) return;
  try {
    assertPathname(pathname);
  } catch {
    return;
  }
  if (blobConfigured()) {
    try {
      const { del } = await blobApi();
      await del(pathname);
    } catch (error) {
      console.error("Blob delete failed:", error instanceof Error ? error.message : "unknown");
    }
    return;
  }
  await rm(resolveLocalBlob(pathname), { force: true });
}

export async function readUrl(pathname) {
  const access = blobAccess();
  const { head, issueSignedToken, presignUrl } = await blobApi();
  if (access === "public") {
    const meta = await head(pathname);
    return meta?.url || null;
  }
  const validUntil = Date.now() + 10 * 60 * 1000;
  const signed = await issueSignedToken({
    pathname,
    operations: ["get"],
    validUntil,
  });
  const result = await presignUrl(signed, {
    operation: "get",
    pathname,
    access: "private",
    validUntil,
  });
  return result.presignedUrl;
}

export async function putFile(pathname, filePath, contentType) {
  assertPathname(pathname);
  const info = await stat(filePath);
  if (!info.isFile() || info.size <= 0) throw new Error("The rendered file is empty.");
  if (info.size > MAX_OUTPUT_BYTES) throw new Error("The rendered file is too large.");
  const { put } = await blobApi();
  const body = info.size > 512 * 1024 * 1024 ? createReadStream(filePath) : await readFile(filePath);
  const blob = await put(pathname, body, {
    access: blobAccess(),
    contentType,
    addRandomSuffix: false,
    allowOverwrite: true,
    multipart: info.size > 16 * 1024 * 1024,
  });
  return blob.pathname;
}
