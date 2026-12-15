export const MAX_LOGIN_ATTEMPTS = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

function createAttemptLimiter(maxAttempts, windowMs) {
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

  return {
    allowed(ip, now = Date.now()) {
      prune(now);
      const entry = current(ip, now);
      if (!entry) return true;
      return entry.count < maxAttempts;
    },
    record(ip, now = Date.now()) {
      const entry = current(ip, now);
      if (!entry) {
        attempts.set(ip, { count: 1, resetAt: now + windowMs });
        return;
      }
      entry.count += 1;
    },
    clear(ip) {
      attempts.delete(ip);
    },
    retryAfterSeconds(ip, now = Date.now()) {
      const entry = current(ip, now);
      if (!entry) return Math.ceil(windowMs / 1000);
      return Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    },
    reset() {
      attempts.clear();
    },
  };
}

const loginAttempts = createAttemptLimiter(MAX_LOGIN_ATTEMPTS, LOGIN_WINDOW_MS);

export function loginAllowed(ip, now = Date.now()) {
  return loginAttempts.allowed(ip, now);
}

export function recordLoginFailure(ip, now = Date.now()) {
  loginAttempts.record(ip, now);
}

export function clearLoginFailures(ip) {
  loginAttempts.clear(ip);
}

export function loginRetryAfterSeconds(ip, now = Date.now()) {
  return loginAttempts.retryAfterSeconds(ip, now);
}

export function resetLoginAttempts() {
  loginAttempts.reset();
}

// Separate counter so the public hash route cannot lock sign-in.
const hashAttempts = createAttemptLimiter(MAX_LOGIN_ATTEMPTS, LOGIN_WINDOW_MS);

export function hashAllowed(ip, now = Date.now()) {
  return hashAttempts.allowed(ip, now);
}

export function recordHashAttempt(ip, now = Date.now()) {
  hashAttempts.record(ip, now);
}

export function hashRetryAfterSeconds(ip, now = Date.now()) {
  return hashAttempts.retryAfterSeconds(ip, now);
}

export function resetHashAttempts() {
  hashAttempts.reset();
}

// Separate from sign-in so a locked password change does not lock /login.
const passwordChangeAttempts = createAttemptLimiter(MAX_LOGIN_ATTEMPTS, LOGIN_WINDOW_MS);

export function passwordChangeAllowed(ip, now = Date.now()) {
  return passwordChangeAttempts.allowed(ip, now);
}

export function recordPasswordChangeFailure(ip, now = Date.now()) {
  passwordChangeAttempts.record(ip, now);
}

export function clearPasswordChangeFailures(ip) {
  passwordChangeAttempts.clear(ip);
}

export function passwordChangeRetryAfterSeconds(ip, now = Date.now()) {
  return passwordChangeAttempts.retryAfterSeconds(ip, now);
}

export function resetPasswordChangeAttempts() {
  passwordChangeAttempts.reset();
}
