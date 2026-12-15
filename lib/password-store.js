import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseHash } from "./password.js";

// Private blob. Overwrites must be read with useCache: false; a cached read can
// return the previous hash for up to 60 seconds, which would reject the new session.
export const PASSWORD_BLOB_PATH = "auth/admin-password.json";
const MAX_RECORD_BYTES = 4096;

export const STORE_UNCONFIGURED =
  "A private Vercel Blob store is not connected, so a new password cannot be saved on this deployment yet. Set BLOB_ACCESS=private, or connect a store so BLOB_STORE_ID is set.";
export const STORE_NOT_PRIVATE =
  "The password hash can only be stored in a private Blob store. Set BLOB_ACCESS=private. The current password is unchanged.";
export const STORE_FAILED =
  "The new password could not be saved. The current password is unchanged.";

export class PasswordStoreError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "PasswordStoreError";
    this.code = code;
  }
}

let blobClientForTests = null;

export function setBlobClientForTests(client) {
  blobClientForTests = client;
}

export function passwordStoreKind() {
  if (hasBlobCredentials()) return "blob";
  if (!process.env.VERCEL && fileStorePath()) return "file";
  return "unconfigured";
}

export function passwordStoreConfigured() {
  return passwordStoreKind() !== "unconfigured";
}

export async function readPasswordOverride() {
  const kind = passwordStoreKind();
  if (kind === "unconfigured") return null;
  const text = kind === "file" ? await readFileRecord() : await readBlobRecord();
  if (text == null) return null;
  return parseStoredRecord(text);
}

export async function writePasswordOverride(hash) {
  if (typeof hash !== "string" || !parseHash(hash)) {
    throw new PasswordStoreError("invalid", STORE_FAILED);
  }
  const body = JSON.stringify({ hash, updatedAt: new Date().toISOString() });
  const kind = passwordStoreKind();
  if (kind === "file") {
    await writeFileRecord(body);
    return;
  }
  if (kind === "blob") {
    await writeBlobRecord(body);
    return;
  }
  throw new PasswordStoreError("unconfigured", STORE_UNCONFIGURED);
}

function hasBlobCredentials() {
  return Boolean(
    (process.env.BLOB_STORE_ID || "").trim() || (process.env.BLOB_READ_WRITE_TOKEN || "").trim(),
  );
}

function fileStorePath() {
  const path = (process.env.PASSWORD_STORE_FILE || "").trim();
  return path || null;
}

function passwordBlobAccess() {
  const value = (process.env.BLOB_ACCESS || "private").trim().toLowerCase();
  if (value !== "private") throw new PasswordStoreError("public", STORE_NOT_PRIVATE);
  return "private";
}

function parseStoredRecord(text) {
  if (typeof text !== "string" || Buffer.byteLength(text) > MAX_RECORD_BYTES) {
    throw new PasswordStoreError("invalid", STORE_FAILED);
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new PasswordStoreError("invalid", STORE_FAILED);
  }
  if (!data || typeof data !== "object" || typeof data.hash !== "string" || !parseHash(data.hash)) {
    throw new PasswordStoreError("invalid", STORE_FAILED);
  }
  return data.hash;
}

async function readFileRecord() {
  try {
    return await readFile(fileStorePath(), "utf8");
  } catch (error) {
    if (error && error.code === "ENOENT") return null;
    throw new PasswordStoreError("unavailable", STORE_FAILED);
  }
}

async function writeFileRecord(body) {
  const path = fileStorePath();
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, body, { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, path);
  await chmod(path, 0o600);
}

async function blobApi() {
  if (blobClientForTests) return blobClientForTests;
  return import("@vercel/blob");
}

async function readBlobRecord() {
  const access = passwordBlobAccess();
  let result;
  try {
    const { get } = await blobApi();
    result = await get(PASSWORD_BLOB_PATH, { access, useCache: false });
  } catch (error) {
    if (error instanceof PasswordStoreError) throw error;
    throw new PasswordStoreError("unavailable", STORE_FAILED);
  }
  if (result == null) return null;
  if (result.statusCode !== 200 || !result.stream) {
    throw new PasswordStoreError("unavailable", STORE_FAILED);
  }
  return readStreamText(result.stream, MAX_RECORD_BYTES);
}

async function writeBlobRecord(body) {
  const access = passwordBlobAccess();
  try {
    const { put } = await blobApi();
    await put(PASSWORD_BLOB_PATH, body, {
      access,
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
      cacheControlMaxAge: 60,
    });
  } catch {
    throw new PasswordStoreError("unavailable", STORE_FAILED);
  }
}

async function readStreamText(stream, maxBytes) {
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new PasswordStoreError("invalid", STORE_FAILED);
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}
