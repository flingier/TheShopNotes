import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import login from "../api/login.js";
import { applyFinalStepMigration } from "../lib/bench-seed.js";
import {
  FINAL_STEP_SEED_ID,
  ensureDocumentFinalStep,
  finalStepId,
  isFinalStep,
} from "../lib/final-step.js";
import { END_SCREEN_SPEC } from "../lib/intro.js";
import { handleProjects } from "../lib/project-http.js";
import { hashPassword } from "../lib/password.js";
import { isProjectId } from "../lib/paths.js";
import { buildRenderPlan } from "../lib/render-plan.js";
import { projectRequestParts } from "../lib/query.js";
import { blankRender } from "../lib/projects.js";
import { createFileStore, getStore, setStoreForTests } from "../lib/store.js";

const PASSWORD = "correct horse battery staple";
const SECRET = "final-step-session-secret-long-ok";

let passwordHash;
let server;
let port;
let root;

function request({ method = "GET", path = "/", headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        const type = String(res.headers["content-type"] || "");
        let payload = null;
        if (type.includes("json") && raw.length) payload = JSON.parse(raw.toString("utf8"));
        resolve({ status: res.statusCode, headers: res.headers, payload, raw });
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}

async function dispatch(req, res) {
  const path = (req.url || "").split("?")[0];
  if (path === "/api/login") return login(req, res);
  if (path === "/api/projects") return handleProjects(req, res, []);
  if (path.startsWith("/api/projects/")) {
    const params = new URLSearchParams((req.url || "").split("?")[1] || "");
    const values = params.getAll("path");
    req.query = { ...(req.query || {}), path: values.length > 1 ? values : values[0] };
    return handleProjects(req, res, projectRequestParts(req));
  }
  res.writeHead(404);
  res.end();
}

async function loginCookie() {
  const signedIn = await request({
    method: "POST",
    path: "/api/login",
    headers: { "Content-Type": "application/json", "X-Real-Ip": "203.0.113.51" },
    body: JSON.stringify({ username: "admin", password: PASSWORD }),
  });
  assert.equal(signedIn.status, 200, signedIn.raw.toString());
  const setCookie = signedIn.headers["set-cookie"];
  const line = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return line.split(";")[0];
}

describe("final step", { concurrency: false }, () => {
  before(async () => {
    passwordHash = await hashPassword(PASSWORD);
    server = createServer((req, res) => {
      Promise.resolve(dispatch(req, res)).catch((error) => {
        if (!res.headersSent) {
          res.writeHead(500);
          res.end(error instanceof Error ? error.message : "error");
        }
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
  });

  after(() => {
    rmSync(root, { recursive: true, force: true });
    return new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "shop-notes-final-"));
    setStoreForTests(createFileStore(join(root, "projects.json")));
    process.env.ADMIN_USERNAME = "admin";
    process.env.ADMIN_PASSWORD_HASH = passwordHash;
    process.env.SESSION_SECRET = SECRET;
    process.env.WORKER_TOKEN = "final-step-worker-token-long-enough";
    process.env.LOCAL_BLOB_DIR = join(root, "blobs");
    process.env.DATABASE_URL = "";
    process.env.POSTGRES_URL = "";
    process.env.BLOB_READ_WRITE_TOKEN = "";
    process.env.BLOB_STORE_ID = "";
    process.env.VERCEL = "";
    delete process.env.VERCEL_ENV;
  });

  test("Final step is created last, stays last, and the end screen closes the render", async () => {
    assert.equal(END_SCREEN_SPEC.duration, 3);
    assert.equal(END_SCREEN_SPEC.width, 1920);
    assert.equal(END_SCREEN_SPEC.fps, 30);
    assert.equal(isProjectId(finalStepId("b1000004-b004-4004-8004-000000000004")), true);
    assert.equal(finalStepId("same"), finalStepId("same"));
    const editor = readFileSync("src/ProjectEditor.jsx", "utf8");
    assert.match(editor, /isFinalStep/);
    assert.match(editor, /It cannot be renamed, moved, or removed/);

    const cookie = await loginCookie();
    const created = await request({
      method: "POST",
      path: "/api/projects",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Drives" }),
    });
    const project = created.payload.project;
    assert.deepEqual(
      project.steps.map((step) => step.title),
      ["Final step"],
    );
    assert.equal(isFinalStep(project.steps[0]), true);
    const id = project.id;
    const added = await request({
      method: "POST",
      path: `/api/projects/${id}/steps`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Frame", subtitle: "Tube" }),
    });
    assert.deepEqual(
      added.payload.project.steps.map((step) => step.title),
      ["Frame", "Final step"],
    );
    const final = added.payload.project.steps[1];
    const renamed = await request({
      method: "PATCH",
      path: `/api/projects/${id}/steps/${final.id}`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Credits" }),
    });
    assert.equal(renamed.status, 400);
    const removed = await request({
      method: "DELETE",
      path: `/api/projects/${id}/steps/${final.id}`,
      headers: { Cookie: cookie },
    });
    assert.equal(removed.status, 400);
    const reordered = await request({
      method: "POST",
      path: `/api/projects/${id}/reorder`,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ ids: [final.id, added.payload.project.steps[0].id] }),
    });
    assert.equal(reordered.status, 400);
    const plan = buildRenderPlan({
      intro: { pathname: "projects/p/intro/a.mp4" },
      ending: { pathname: "projects/p/ending/c.mp4" },
      steps: added.payload.project.steps.map((step) =>
        isFinalStep(step) ? step : { ...step, video: { pathname: "projects/p/step/b.mp4" } },
      ),
    });
    assert.equal(plan.ok, true);
    assert.equal(plan.segments.at(-1).type, "endscreen");
    assert.equal(plan.segments.some((segment) => segment.label === "step-2"), false);
  });

  test("the final-step migration runs once and leaves an existing final step alone", async () => {
    const store = getStore();
    const id = "22222222-2222-4222-8222-222222222222";
    await store.insert({
      id,
      title: "Already built",
      description: "",
      status: "private",
      cover: null,
      intro: null,
      ending: null,
      steps: [{ id: "33333333-3333-4333-8333-333333333333", title: "Hull", subtitle: "", video: null }],
      render: blankRender(),
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      version: 1,
    });
    const listed = await store.list();
    assert.deepEqual(
      listed[0].steps.map((step) => step.title),
      ["Hull", "Final step"],
    );
    assert.equal(listed[0].steps[1].id, finalStepId(id));
    const again = await store.list();
    assert.equal(again[0].steps.filter(isFinalStep).length, 1);
    assert.equal(again[0].steps[1].id, listed[0].steps[1].id);
    const seeds = JSON.parse(readFileSync(`${join(root, "projects.json")}.seeds.json`, "utf8"));
    assert.equal(typeof seeds[FINAL_STEP_SEED_ID], "string");

    const untouched = {
      id: "44444444-4444-4444-8444-444444444444",
      steps: [
        { id: "55555555-5555-4555-8555-555555555555", title: "Keel", subtitle: "", video: null },
        { id: finalStepId("44444444-4444-4444-8444-444444444444"), kind: "endscreen", title: "Final step", subtitle: "", video: null },
      ],
    };
    assert.equal(ensureDocumentFinalStep(untouched), untouched);

    const projects = new Map([
      [
        id,
        {
          id,
          steps: [{ id: "33333333-3333-4333-8333-333333333333", title: "Hull", subtitle: "", video: null }],
        },
      ],
    ]);
    const seedsSeen = new Set();
    const query = {
      async query(sql, params = []) {
        const compact = sql.replace(/\s+/g, " ").trim();
        if (compact.startsWith("INSERT INTO schema_seeds")) {
          if (seedsSeen.has(params[0])) return [];
          seedsSeen.add(params[0]);
          return [{ id: params[0] }];
        }
        if (compact.startsWith("SELECT id, document FROM projects")) {
          return [...projects.entries()].map(([projectId, document]) => ({ id: projectId, document }));
        }
        if (compact.startsWith("UPDATE projects")) {
          projects.set(params[0], JSON.parse(params[1]));
          return [{ id: params[0] }];
        }
        throw new Error(compact);
      },
    };
    const first = await applyFinalStepMigration(query);
    assert.deepEqual(first.updated, [id]);
    assert.equal(projects.get(id).steps.at(-1).title, "Final step");
    const second = await applyFinalStepMigration(query);
    assert.deepEqual(second.updated, []);
    assert.equal(projects.get(id).steps.filter(isFinalStep).length, 1);
  });
});
