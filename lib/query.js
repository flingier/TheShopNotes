export function requestQuery(req, name) {
  const fromQuery = req.query?.[name];
  if (typeof fromQuery === "string") return fromQuery;
  if (Array.isArray(fromQuery) && typeof fromQuery[0] === "string") return fromQuery[0];
  const raw = req.url || "";
  const mark = raw.indexOf("?");
  if (mark < 0) return "";
  return new URLSearchParams(raw.slice(mark + 1)).get(name) || "";
}

export function pathParts(value) {
  if (!value) return [];
  const list = Array.isArray(value) ? value : [value];
  return list.flatMap((part) => String(part).split("/")).filter(Boolean);
}
