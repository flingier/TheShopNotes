#!/usr/bin/env node
// Print a scrypt hash for the ADMIN_PASSWORD_HASH environment variable.
// Usage: node scripts/hash-password.mjs
import { hashPassword } from "../lib/password.js";

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
}

async function readPassword() {
  if (process.argv[2] !== undefined) return process.argv[2];
  if (!process.stdin.isTTY) return readStdin();

  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question("Password: ");
  } finally {
    rl.close();
  }
}

const password = await readPassword();
if (!password) {
  console.error("Provide a password at the prompt, on stdin, or as an argument.");
  process.exit(1);
}
if (password.length < 12) {
  console.error("Warning: use at least 12 characters.");
}

const hash = await hashPassword(password);
process.stdout.write(`${hash}\n`);
console.error("Set this as ADMIN_PASSWORD_HASH in Vercel. Do not commit it.");
