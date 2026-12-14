export function safeNext(raw) {
  if (!raw || typeof raw !== "string") return "/admin";
  let value = raw;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return "/admin";
  }
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    value.includes("://") ||
    value.startsWith("/login")
  ) {
    return "/admin";
  }
  return value;
}
