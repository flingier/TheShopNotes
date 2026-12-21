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
