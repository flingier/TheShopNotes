import { timingSafeEqual } from "node:crypto";

// Compare two strings without leaking the matching prefix through timing.
export function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  if (a.length !== b.length) {
    if (a.length > 0) timingSafeEqual(a, a);
    return false;
  }
  if (a.length === 0) return true;
  return timingSafeEqual(a, b);
}
