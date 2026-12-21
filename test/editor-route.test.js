import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { BENCH_PROJECT_IDS, starterProjectDocs } from "../lib/bench-seed.js";
import { toAdminProject } from "../lib/projects.js";
import { projectRequestParts } from "../lib/query.js";
import { editorProject } from "../src/editor-state.js";
import { readApiResult } from "../src/upload.js";

const LAWN = BENCH_PROJECT_IDS["lawn-robot"];

function jsonResponse({ status = 200, body = {}, type = "application/json; charset=utf-8" } = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get(name) {
        return name.toLowerCase() === "content-type" ? type : "";
      },
    },
    async json() {
      if (typeof body === "string") return JSON.parse(body);
      return body;
    },
  };
}

describe("project editor routing", () => {
  test("deep project API paths are rewritten to the catch-all before the SPA fallback", () => {
    const config = JSON.parse(readFileSync("vercel.json", "utf8"));
    const rewrites = config.rewrites;
    assert.equal(rewrites.length, 3);
    assert.equal(rewrites[0].source, "/api/projects/:path+");
    assert.equal(rewrites[0].destination, "/api/projects/[...path]");
    assert.equal(rewrites[0].destination.includes(":path+"), false);
    assert.equal(rewrites[1].source, "/sitemap.xml");
    assert.equal(rewrites[1].destination, "/api/sitemap");
    assert.equal(rewrites[2].source, "/((?!api/).*)");
    assert.equal(rewrites[2].destination, "/index.html");
    assert.equal(readFileSync("api/projects/[...path].js", "utf8").includes("projectRequestParts"), true);

    function route(pathname) {
      if (/^\/api\/projects\/.+$/.test(pathname)) return "project-api";
      if (/^\/((?!api\/).*)$/.test(pathname)) return "spa";
      return "function";
    }

    assert.equal(route(`/api/projects/${LAWN}`), "project-api");
    assert.equal(route(`/api/projects/${LAWN}/steps`), "project-api");
    assert.equal(route("/api/projects"), "function");
    assert.equal(route("/api/session"), "function");
    assert.equal(route("/api/bench"), "function");
    assert.equal(route(`/admin/projects/${LAWN}`), "spa");
    assert.equal(route("/admin"), "spa");
    assert.equal(route("/"), "spa");
  });

  test("the editor route follows the path an apex 308 keeps", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    const cards = readFileSync("src/bench-cards.js", "utf8");
    assert.match(app, /pathname\.replace\(\/\\\/\+\$\/, ""\)/);
    assert.match(app, /path\.startsWith\("\/admin\/projects\/"\)/);
    assert.match(app, /<ErrorBoundary>/);
    assert.match(cards, /`\/admin\/projects\/\$\{card\.id\}`/);
    assert.equal(cards.includes("https://theshopnotes.com"), false);
    assert.equal(cards.includes("https://www.theshopnotes.com"), false);
  });

  test("the catch-all reads a rewrite query, an encoded path, or the original URL", () => {
    assert.deepEqual(
      projectRequestParts({
        url: `/api/projects/[...path]?path=${LAWN}`,
        query: { path: LAWN },
      }),
      [LAWN],
    );
    assert.deepEqual(
      projectRequestParts({
        url: "/api/projects/[...path]?path=id/steps/step-id",
        query: { path: "id/steps/step-id" },
      }),
      ["id", "steps", "step-id"],
    );
    assert.deepEqual(
      projectRequestParts({
        url: "/api/projects/[...path]?path=id%2Fsteps%2Fstep-id",
        query: { path: "id%2Fsteps%2Fstep-id" },
      }),
      ["id", "steps", "step-id"],
    );
    assert.deepEqual(
      projectRequestParts({
        url: `/api/projects/${LAWN}/steps/step-id`,
        query: { path: [LAWN, "steps", "step-id"] },
      }),
      [LAWN, "steps", "step-id"],
    );
    assert.deepEqual(
      projectRequestParts({
        url: `/api/projects/${LAWN}/reorder`,
        query: {},
      }),
      [LAWN, "reorder"],
    );
    assert.deepEqual(
      projectRequestParts({
        url: "/api/projects/[...path]",
        query: {},
      }),
      [],
    );
    // Vercel compiles ":path+" inside a query string as a trailing space.
    assert.deepEqual(
      projectRequestParts({
        url: `/api/projects/[...path]?path=${LAWN}%20`,
        query: { path: `${LAWN} ` },
      }),
      [LAWN],
    );
    assert.deepEqual(
      projectRequestParts({
        url: "/api/projects/[...path]?path=id/steps/step-id%20",
        query: { path: "id/steps/step-id " },
      }),
      ["id", "steps", "step-id"],
    );
  });

  test("an HTML success is an error, and every seeded project is editable", async () => {
    await assert.rejects(
      () =>
        readApiResult({
          status: 200,
          ok: true,
          headers: { get: () => "text/html; charset=utf-8" },
          async json() {
            throw new Error("not json");
          },
        }),
      (error) => error.message === "The server returned a page instead of data." && error.status === 200,
    );
    await assert.rejects(
      () => readApiResult(jsonResponse({ status: 404, body: { error: "That project is not available." } })),
      (error) => error.status === 404 && error.message === "That project is not available.",
    );

    const docs = starterProjectDocs();
    assert.equal(docs.length, 4);
    for (const doc of docs) {
      const project = editorProject(toAdminProject(doc));
      assert.equal(project.id, doc.id);
      assert.equal(project.title, doc.title);
      assert.equal(project.description, doc.description);
      assert.equal(project.status, "preview");
      assert.equal(project.cover.src, doc.cover.src);
      assert.equal(project.steps.length, 1);
      assert.equal(project.steps[0].title, "Final step");
      assert.equal(project.steps[0].kind, "endscreen");
      assert.equal(project.render.status, "idle");
    }
    assert.throws(() => editorProject(undefined), (error) => error.status === 502);
    assert.throws(() => editorProject({}), (error) => error.message === "The project could not be opened.");
    const created = editorProject(
      toAdminProject({
        id: "11111111-1111-4111-8111-111111111111",
        title: "New hull",
        description: "",
        status: "private",
        cover: null,
        intro: null,
        ending: null,
        steps: [],
        render: {
          status: "idle",
          log: "",
          error: "",
          outputPathname: null,
          youtubeMock: false,
          youtubeUrl: null,
          stale: false,
        },
      }),
    );
    assert.equal(created.title, "New hull");
    assert.equal(created.status, "private");
  });

  test("a render crash shows a page instead of an empty shell", () => {
    const boundary = readFileSync("src/ErrorBoundary.jsx", "utf8");
    const editor = readFileSync("src/ProjectEditor.jsx", "utf8");
    const app = readFileSync("src/App.jsx", "utf8");
    assert.match(boundary, /getDerivedStateFromError/);
    assert.match(boundary, /<Shell>/);
    assert.match(boundary, /This page could not be shown\./);
    assert.match(boundary, /role="alert"/);
    assert.match(boundary, /Try again/);
    assert.match(app, /<ErrorBoundary>\s*<Routes \/>\s*<\/ErrorBoundary>/);
    assert.match(editor, /editorProject\(next\)/);
    const name = editor.indexOf(">Name<");
    const description = editor.indexOf(">Description<");
    const image = editor.indexOf('label="Image"');
    const steps = editor.indexOf("<h2>Steps</h2>");
    assert.ok(name > -1 && description > name && image > description && steps > image);
    assert.match(editor, /id="project-image"/);
    assert.match(editor, /Could not open this project\./);
    assert.match(editor, /role="alert"/);
    assert.match(editor, /err\.status === 404/);
  });
});
