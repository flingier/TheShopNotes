export function requestQuery(req, name) {
  const fromQuery = req.query?.[name];
  if (typeof fromQuery === "string") return fromQuery;
  if (Array.isArray(fromQuery) && typeof fromQuery[0] === "string") return fromQuery[0];
  const raw = req.url || "";
  const mark = raw.indexOf("?");
  if (mark < 0) return "";
  return new URLSearchParams(raw.slice(mark + 1)).get(name) || "";
}

function decodePart(value) {
  const text = String(value);
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    decoded = text;
  }
  // A "+" modifier in a rewrite query is compiled as a trailing space (%20).
  return decoded.trim();
}

export function pathParts(value) {
  if (value == null || value === "") return [];
  const list = Array.isArray(value) ? value : [value];
  return list.flatMap((part) => decodePart(part).split("/").map((segment) => segment.trim())).filter(Boolean);
}

const PROJECT_PREFIX = "/api/projects/";

// The catch-all function is deployed at the literal path /api/projects/[...path].
// A rewrite supplies the real segments in the path query. Dev passes them on req.query.
// A request whose URL still has /api/projects/<id> is used when neither is set.
export function projectRequestParts(req) {
  const fromQuery = pathParts(req?.query?.path);
  if (fromQuery.length) return fromQuery;
  const fromSearch = pathParts(requestQuery(req || {}, "path"));
  if (fromSearch.length) return fromSearch;
  const pathname = String(req?.url || "").split("?")[0];
  if (!pathname.startsWith(PROJECT_PREFIX)) return [];
  const rest = pathname.slice(PROJECT_PREFIX.length);
  if (!rest || rest.startsWith("[")) return [];
  return pathParts(rest);
}
