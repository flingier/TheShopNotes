export const MAX_LOGIN_ATTEMPTS = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

const attempts = new Map();

function prune(now) {
  if (attempts.size < 500) return;
  for (const [ip, entry] of attempts) {
    if (entry.resetAt <= now) attempts.delete(ip);
  }
  while (attempts.size > 500) {
    const oldest = attempts.keys().next().value;
    attempts.delete(oldest);
  }
}

function current(ip, now) {
  const entry = attempts.get(ip);
  if (!entry || entry.resetAt <= now) return null;
  return entry;
}

export function loginAllowed(ip, now = Date.now()) {
  prune(now);
  const entry = current(ip, now);
  if (!entry) return true;
  return entry.count < MAX_LOGIN_ATTEMPTS;
}

export function recordLoginFailure(ip, now = Date.now()) {
  const entry = current(ip, now);
  if (!entry) {
    attempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return;
  }
  entry.count += 1;
}

export function clearLoginFailures(ip) {
  attempts.delete(ip);
}

export function loginRetryAfterSeconds(ip, now = Date.now()) {
  const entry = current(ip, now);
  if (!entry) return Math.ceil(LOGIN_WINDOW_MS / 1000);
  return Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
}

export function resetLoginAttempts() {
  attempts.clear();
}
