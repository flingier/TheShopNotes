import { parseHash } from "./password.js";
import { readPasswordOverride } from "./password-store.js";

export class AuthConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "AuthConfigError";
  }
}

const MIN_SECRET_LENGTH = 32;

export function getAuthConfig() {
  const rawUsername = process.env.ADMIN_USERNAME;
  const username = (rawUsername === undefined ? "admin" : rawUsername).trim();
  if (!username || username.length > 64) {
    throw new AuthConfigError("ADMIN_USERNAME is empty or too long.");
  }

  const passwordHash = (process.env.ADMIN_PASSWORD_HASH || "").trim();
  if (!passwordHash) {
    throw new AuthConfigError("ADMIN_PASSWORD_HASH is not set.");
  }
  if (!parseHash(passwordHash)) {
    throw new AuthConfigError(
      "ADMIN_PASSWORD_HASH must be a scrypt hash from scripts/hash-password.mjs.",
    );
  }

  const sessionSecret = (process.env.SESSION_SECRET || "").trim();
  if (sessionSecret.length < MIN_SECRET_LENGTH) {
    throw new AuthConfigError(
      "SESSION_SECRET must be at least 32 characters.",
    );
  }

  return { username, passwordHash, sessionSecret };
}

// Blob or local file override wins. A missing override keeps ADMIN_PASSWORD_HASH.
export async function getEffectiveAuthConfig() {
  const config = getAuthConfig();
  const override = await readPasswordOverride();
  if (!override) return config;
  return { ...config, passwordHash: override };
}
