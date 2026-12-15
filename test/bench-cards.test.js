import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { chooseBenchCards } from "../src/bench-cards.js";
import { benchProjects } from "../src/notes.js";

const live = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    title: "Wing rib",
    description: "A balsa test piece.",
    status: "public",
    coverPathname: null,
  },
];

describe("bench cards", () => {
  test("an empty list keeps the four static workshop cards", () => {
    const chosen = chooseBenchCards([]);
    assert.equal(chosen.live, false);
    assert.equal(chosen.cards, benchProjects);
    assert.deepEqual(
      chosen.cards.map((card) => card.id),
      ["ekranoplan", "high-pivot-mountain-bike", "jetboard", "lawn-robot"],
    );
  });

  test("a missing or failed payload keeps the static cards", () => {
    for (const payload of [null, undefined, {}, { projects: null }]) {
      const projects = payload && "projects" in payload ? payload.projects : payload;
      const chosen = chooseBenchCards(projects);
      assert.equal(chosen.live, false);
      assert.equal(chosen.cards, benchProjects);
    }
  });

  test("database projects replace the static cards when any exist", () => {
    const chosen = chooseBenchCards(live);
    assert.equal(chosen.live, true);
    assert.equal(chosen.cards, live);
    assert.equal(chosen.cards[0].title, "Wing rib");
  });
});
