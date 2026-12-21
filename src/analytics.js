import { inject } from "@vercel/analytics";

// Private pages (admin, login, profile) are not counted, so the numbers
// reflect visitors to the public notes rather than our own editing.
const PRIVATE_PATHS = [/^\/admin(\/|$)/, /^\/login\/?$/, /^\/profile\/?$/, /^\/password-hash\/?$/];

export function isPrivatePath(pathname) {
  return PRIVATE_PATHS.some((pattern) => pattern.test(pathname));
}

export function startAnalytics() {
  inject({
    beforeSend(event) {
      return isPrivatePath(new URL(event.url).pathname) ? null : event;
    },
  });
}
