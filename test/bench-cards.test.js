import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { benchCardActions, chooseBenchCards } from "../src/bench-cards.js";
import { toBenchCard } from "../lib/projects.js";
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

  test("visitors get Open on public cards and nothing on preview cards", () => {
    const preview = { id: "preview-id", status: "preview" };
    const published = { id: "public-id", status: "public" };
    assert.deepEqual(benchCardActions(preview, { live: true, admin: false }), {
      openHref: null,
      editHref: null,
    });
    assert.deepEqual(benchCardActions(published, { live: true, admin: false }), {
      openHref: "/projects/public-id",
      editHref: null,
    });
    assert.deepEqual(benchCardActions(preview, { live: false, admin: true }), {
      openHref: null,
      editHref: null,
    });
    assert.deepEqual(benchCardActions({ id: "", status: "public" }, { live: true, admin: false }), {
      openHref: null,
      editHref: null,
    });
  });

  test("an admin session can edit bench cards and still open public ones", () => {
    const preview = { id: "preview-id", status: "preview" };
    const published = { id: "public-id", status: "public" };
    assert.deepEqual(benchCardActions(preview, { live: true, admin: true }), {
      openHref: null,
      editHref: "/admin/projects/preview-id",
    });
    assert.deepEqual(benchCardActions(published, { live: true, admin: true }), {
      openHref: "/projects/public-id",
      editHref: "/admin/projects/public-id",
    });
    assert.deepEqual(benchCardActions({ id: "x", status: "private" }, { live: true, admin: true }), {
      openHref: null,
      editHref: null,
    });
  });

  test("a preview bench card does not carry editor or video fields", () => {
    const card = toBenchCard({
      id: "11111111-1111-4111-8111-111111111111",
      title: "Hull",
      description: "Preview only.",
      status: "preview",
      cover: { pathname: "projects/secret/cover/drawing.webp" },
      intro: { pathname: "secret-intro" },
      ending: { pathname: "secret-ending" },
      steps: [{ id: "step", title: "Cut", video: { pathname: "secret-video" } }],
      render: {
        status: "idle",
        youtubeUrl: "https://www.youtube.com/watch?v=secretvid1",
        log: "secret-log",
      },
    });
    assert.deepEqual(card, {
      id: "11111111-1111-4111-8111-111111111111",
      title: "Hull",
      description: "Preview only.",
      status: "preview",
      coverPathname: "projects/secret/cover/drawing.webp",
    });
    const serialized = JSON.stringify(card);
    assert.equal(serialized.includes("secret-intro"), false);
    assert.equal(serialized.includes("secret-video"), false);
    assert.equal(serialized.includes("secretvid1"), false);
    assert.equal(serialized.includes("secret-log"), false);
  });

  test("a preview card carries its finished preview video, and other statuses do not", () => {
    const doc = {
      id: "11111111-1111-4111-8111-111111111111",
      title: "Hull",
      description: "Preview only.",
      status: "preview",
      cover: null,
      steps: [],
      render: { status: "idle", outputPathname: "projects/x/render/final.mp4" },
      previewRender: { status: "done", outputPathname: "projects/x/render/cut.mp4", log: "secret-log" },
    };
    const card = toBenchCard(doc);
    assert.equal(card.previewVideoPathname, "projects/x/render/cut.mp4");
    assert.equal(JSON.stringify(card).includes("final.mp4"), false);
    assert.equal(JSON.stringify(card).includes("secret-log"), false);
    assert.equal(toBenchCard({ ...doc, status: "public" }).previewVideoPathname, undefined);
    assert.equal(toBenchCard({ ...doc, status: "private" }).previewVideoPathname, undefined);
  });
});
