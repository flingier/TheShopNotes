import { listProjects } from "./projects.js";

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function siteOrigin(req) {
  const host = req.headers["x-forwarded-host"] || req.headers.host || "theshopnotes.com";
  const proto = req.headers["x-forwarded-proto"] || "https";
  return `${proto}://${host}`;
}

// Only the home page and public projects are listed; admin and preview pages stay out.
export function buildSitemap(origin, projects) {
  const urls = [{ loc: `${origin}/` }];
  for (const project of projects) {
    const lastmod = project.updatedAt || project.createdAt;
    urls.push({
      loc: `${origin}/projects/${encodeURIComponent(project.id)}`,
      lastmod: lastmod ? new Date(lastmod).toISOString().slice(0, 10) : null,
    });
  }
  const body = urls
    .map(({ loc, lastmod }) =>
      lastmod
        ? `  <url><loc>${escapeXml(loc)}</loc><lastmod>${lastmod}</lastmod></url>`
        : `  <url><loc>${escapeXml(loc)}</loc></url>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export async function handleSitemap(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET" });
    return res.end();
  }
  try {
    const xml = buildSitemap(siteOrigin(req), await listProjects({ admin: false }));
    res.writeHead(200, {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=0, s-maxage=3600",
    });
    res.end(req.method === "HEAD" ? undefined : xml);
  } catch {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Sitemap unavailable.");
  }
}
