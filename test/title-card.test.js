import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutTitleCard, wrapText } from "../worker/title-card.mjs";

test("descriptions wrap on word boundaries and keep typed line breaks", () => {
  assert.deepEqual(wrapText("one two three four", 9), ["one two", "three", "four"]);
  assert.deepEqual(wrapText("first line\nsecond", 40), ["first line", "second"]);
  assert.deepEqual(wrapText("abcdefghij", 4), ["abcd", "efgh", "ij"]);
  for (const line of wrapText("word ".repeat(200), 62)) assert.ok(line.length <= 62);
});

test("a title card stacks a bold title, a rule, then the wrapped description on screen", () => {
  const description = "Start with the first stage and the parts that mate with it. ".repeat(8).trim();
  const { lines, rule } = layoutTitleCard({ title: "Waterjet assembly", description });
  const titles = lines.filter((line) => line.role === "title");
  const body = lines.filter((line) => line.role === "description");
  assert.equal(titles.length, 1);
  assert.ok(body.length > 1);
  assert.ok(titles[0].size > body[0].size);
  assert.ok(rule.y > titles[0].y && rule.y < body[0].y);
  for (const line of lines) {
    assert.ok(line.y >= 40 && line.y + line.size <= 1040, `line at ${line.y} is off screen`);
  }
  assert.equal(body.map((line) => line.text).join(" "), description);
});

test("a short card is centred and has no description lines when none is given", () => {
  const { lines, rule } = layoutTitleCard({ title: "Ribs", description: "" });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].size, 120);
  assert.ok(Math.abs(lines[0].y + (rule.y + rule.height - lines[0].y) / 2 - 540) < 30);
});

test("preview renders carry the red ribbon in the top-right corner, final renders do not", { timeout: 120000 }, async (t) => {
  const { spawnSync } = await import("node:child_process");
  if (spawnSync("ffmpeg", ["-version"]).status !== 0) {
    t.skip("ffmpeg is not installed");
    return;
  }
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { renderSegments } = await import("../worker/render.mjs");
  const root = mkdtempSync(join(tmpdir(), "shop-notes-ribbon-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const segments = [
    { type: "title", title: "One", subtitle: "", label: "a" },
    { type: "title", title: "Two", subtitle: "", label: "b" },
  ];
  // Sample a pixel on the ribbon's centre line, near the top-right corner.
  function corner(file) {
    const out = spawnSync("ffmpeg", [
      "-v", "error", "-ss", "0.5", "-i", file, "-vf", "crop=2:2:1660:20", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
    ]);
    return [...out.stdout];
  }
  const preview = await renderSegments({ segments, workDir: join(root, "p"), seconds: 1, previewRibbon: true });
  const final = await renderSegments({ segments, workDir: join(root, "f"), seconds: 1 });
  const [pr, pg, pb] = corner(preview.output);
  const [fr, , fb] = corner(final.output);
  assert.ok(pr > 150 && pg < 80 && pb < 90, `expected red, got ${pr},${pg},${pb}`);
  assert.ok(fr < 60 && fb > fr, `expected navy, got ${fr},${fb}`);
});
