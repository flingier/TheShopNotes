import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSitemap } from "../lib/sitemap.js";

test("sitemap lists the home page and public projects", () => {
  const xml = buildSitemap("https://theshopnotes.com", [
    { id: "jetboard", updatedAt: "2026-12-20T10:00:00.000Z" },
    { id: "a&b", createdAt: "2026-12-01T10:00:00.000Z" },
  ]);
  assert.match(xml, /<loc>https:\/\/theshopnotes\.com\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/theshopnotes\.com\/projects\/jetboard<\/loc><lastmod>2026-12-20<\/lastmod>/);
  assert.match(xml, /\/projects\/a%26b<\/loc><lastmod>2026-12-01<\/lastmod>/);
  assert.doesNotMatch(xml, /admin/);
});
