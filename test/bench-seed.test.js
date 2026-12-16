import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { benchProjects } from "../src/notes.js";
import {
  BENCH_PROJECT_IDS,
  BENCH_SEED_ID,
  benchSeedStatement,
  ensureSchemaAndSeed,
  projectsToInsert,
  seedBenchProjects,
  starterProjectDocs,
} from "../lib/bench-seed.js";
import { editorCoverSrc, staticCoverImage } from "../lib/cover.js";
import { isProjectId } from "../lib/paths.js";
import { deleteProject, getProject, listBench, listProjects, toBenchCard, updateProject } from "../lib/projects.js";
import { createFileStore, setStoreForTests } from "../lib/store.js";

function freshStore() {
  const root = mkdtempSync(join(tmpdir(), "shop-notes-seed-"));
  const store = createFileStore(join(root, "projects.json"));
  setStoreForTests(store);
  process.env.DATABASE_URL = "";
  process.env.POSTGRES_URL = "";
  process.env.BLOB_READ_WRITE_TOKEN = "";
  process.env.BLOB_STORE_ID = "";
  process.env.VERCEL = "";
  delete process.env.VERCEL_ENV;
  return { root, store };
}

function schemaDb() {
  const projects = new Map();
  const seeds = new Set();
  const statements = [];
  return {
    projects,
    seeds,
    statements,
    async query(sql, params = []) {
      const compact = sql.replace(/\s+/g, " ").trim();
      statements.push(compact);
      if (compact.startsWith("CREATE TABLE IF NOT EXISTS projects")) return [];
      if (compact.startsWith("CREATE TABLE IF NOT EXISTS schema_seeds")) return [];
      if (compact.startsWith("INSERT INTO schema_seeds")) {
        if (seeds.has(params[0])) return [];
        seeds.add(params[0]);
        return [{ id: params[0] }];
      }
      if (compact.startsWith("SELECT id, document FROM projects")) {
        return [...projects.entries()].map(([id, document]) => ({ id, document }));
      }
      if (compact.startsWith("UPDATE projects")) {
        const id = params[0];
        const doc = JSON.parse(params[1]);
        projects.set(id, doc);
        return [{ id }];
      }
      if (!compact.startsWith("WITH claim AS")) throw new Error(`Unexpected SQL: ${compact}`);
      if (!compact.includes("INSERT INTO schema_seeds (id)")) throw new Error("missing seed insert");
      if (!compact.includes("INSERT INTO projects")) throw new Error("missing project insert");
      if ((compact.match(/ON CONFLICT \(id\) DO NOTHING/g) || []).length < 2) {
        throw new Error("both inserts must ignore conflicts");
      }
      if (!compact.includes("WHERE EXISTS (SELECT 1 FROM claim)")) {
        throw new Error("project insert must depend on the seed claim");
      }
      if (compact.includes("Ekranoplan") || compact.includes(BENCH_SEED_ID)) {
        throw new Error("seed data must be bound as parameters");
      }
      const docs = [];
      for (let index = 1; index < params.length; index += 4) docs.push(JSON.parse(params[index + 1]));
      if (seeds.has(params[0])) return [];
      seeds.add(params[0]);
      const inserting = projectsToInsert(false, docs, new Set(projects.keys()));
      for (const doc of inserting) projects.set(doc.id, structuredClone(doc));
      return inserting.map((doc) => ({ id: doc.id }));
    },
  };
}

describe("bench seed", { concurrency: false }, () => {
  let root;

  afterEach(() => {
    setStoreForTests(null);
    if (root) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  test("starter rows match the static cards and point at the drawings", () => {
    const docs = starterProjectDocs();
    assert.deepEqual(
      docs.map((doc) => [doc.slug, doc.title, doc.description, doc.cover.src]),
      benchProjects.map((card) => [card.id, card.title, card.description, card.image.src]),
    );
    assert.deepEqual(
      docs.map((doc) => doc.status),
      ["preview", "preview", "preview", "preview"],
    );
    for (const doc of docs) {
      assert.equal(isProjectId(doc.id), true);
      assert.equal(existsSync(join(process.cwd(), "public", doc.cover.src.slice(1))), true);
      assert.equal(doc.cover.width, 1280);
      assert.equal(doc.cover.height, 720);
      assert.equal(staticCoverImage(doc.cover).alt, doc.cover.alt);
    }
    assert.deepEqual(docs.map((doc) => doc.id), [
      BENCH_PROJECT_IDS.ekranoplan,
      BENCH_PROJECT_IDS["high-pivot-mountain-bike"],
      BENCH_PROJECT_IDS.jetboard,
      BENCH_PROJECT_IDS["lawn-robot"],
    ]);
  });

  test("a recorded seed inserts nothing, and an existing id is not overwritten", () => {
    const docs = starterProjectDocs();
    assert.equal(projectsToInsert(true, docs, new Set()).length, 0);
    const pending = projectsToInsert(false, docs, new Set([docs[0].id]));
    assert.deepEqual(
      pending.map((doc) => doc.id),
      docs.slice(1).map((doc) => doc.id),
    );
    assert.equal(staticCoverImage({ src: "https://example.com/bench/lawn-robot.webp" }), null);
    assert.equal(staticCoverImage({ src: "/bench/../secret.webp" }), null);
    const uploaded = editorCoverSrc({
      pathname: `${"projects/"}${docs[0].id}/cover/drawing.webp`,
    });
    assert.match(uploaded.src, /^\/api\/media\?pathname=/);
    const card = toBenchCard({ ...docs[0], status: "private" });
    assert.equal(card.image, undefined);
    assert.equal(card.coverPathname, null);
  });

  test("the schema seed runs once and does not restore edits or deletes", async () => {
    const db = schemaDb();
    await ensureSchemaAndSeed(db);
    assert.match(db.statements.join("\n"), /CREATE TABLE IF NOT EXISTS schema_seeds/);
    assert.equal(db.seeds.has(BENCH_SEED_ID), true);
    assert.equal(db.projects.size, 4);
    const lawn = db.projects.get(BENCH_PROJECT_IDS["lawn-robot"]);
    assert.equal(lawn.status, "preview");
    assert.equal(lawn.slug, "lawn-robot");
    assert.equal(lawn.cover.src, "/bench/lawn-robot.webp");
    assert.equal(lawn.title, "Lawn robot");

    const ekranoplan = BENCH_PROJECT_IDS.ekranoplan;
    db.projects.get(ekranoplan).title = "Ekranoplan mk2";
    db.projects.get(ekranoplan).description = "A longer hull";
    db.projects.delete(BENCH_PROJECT_IDS.jetboard);
    await ensureSchemaAndSeed(db);
    await ensureSchemaAndSeed(db);
    assert.equal(db.projects.size, 3);
    assert.equal(db.projects.has(BENCH_PROJECT_IDS.jetboard), false);
    assert.equal(db.projects.get(ekranoplan).title, "Ekranoplan mk2");
    assert.equal(db.projects.get(ekranoplan).description, "A longer hull");
    assert.equal(db.projects.get(ekranoplan).cover.src, "/bench/ekranoplan.webp");
  });

  test("the seed statement keeps project text out of the SQL", () => {
    const statement = benchSeedStatement();
    assert.equal(statement.params[0], BENCH_SEED_ID);
    assert.equal(statement.sql.includes("Ekranoplan"), false);
    assert.equal(statement.sql.includes(BENCH_SEED_ID), false);
    const docs = starterProjectDocs();
    docs.forEach((doc, index) => {
      const offset = 1 + index * 4;
      assert.equal(statement.params[offset], doc.id);
      assert.deepEqual(JSON.parse(statement.params[offset + 1]), doc);
      assert.equal(statement.params[offset + 2], doc.version);
      assert.equal(statement.params[offset + 3], doc.updatedAt);
    });
  });

  test("file storage seeds once, keeps edits, and does not recreate deletes", async () => {
    const opened = freshStore();
    root = opened.root;
    const { store } = opened;
    assert.deepEqual(await listBench(), []);

    const custom = starterProjectDocs()[0];
    custom.title = "Owner title";
    await store.insert(custom);

    const first = await seedBenchProjects(store);
    assert.equal(first.inserted.length, 3);
    assert.equal(first.inserted.includes(custom.id), false);
    const second = await seedBenchProjects(store);
    assert.deepEqual(second.inserted, []);
    assert.equal((await store.list()).length, 4);
    assert.equal((await store.get(custom.id)).title, "Owner title");

    const cards = await listBench();
    assert.deepEqual(
      cards.map((card) => card.title),
      ["Owner title", "High-pivot mountain bike", "Jetboard", "Lawn robot"],
    );
    const lawn = cards.find((card) => card.title === "Lawn robot");
    assert.equal(lawn.status, "preview");
    assert.equal(lawn.image.src, "/bench/lawn-robot.webp");
    assert.equal(lawn.image.width, 1280);
    assert.equal(lawn.image.height, 720);
    assert.match(lawn.image.alt, /tracked robotic lawn mower/);
    assert.equal(lawn.coverPathname, null);
    assert.deepEqual(await listProjects({ admin: false }), []);
    const admin = await listProjects({ admin: true });
    assert.equal(admin.length, 4);
    assert.equal(admin.every((item) => item.status === "preview" || item.title === "Owner title"), true);

    const openedProject = await getProject(lawn.id, { admin: true });
    assert.equal(openedProject.cover.src, "/bench/lawn-robot.webp");
    assert.equal(openedProject.status, "preview");
    await assert.rejects(
      () => getProject(lawn.id, { admin: false }),
      (error) => error.status === 404,
    );

    const bike = cards.find((card) => card.title === "High-pivot mountain bike");
    await updateProject(bike.id, { title: "Idler bike", description: "Shorter note" });
    await deleteProject(BENCH_PROJECT_IDS.jetboard);
    await seedBenchProjects(store);
    const after = await listBench();
    assert.equal(after.some((card) => card.id === BENCH_PROJECT_IDS.jetboard), false);
    const edited = after.find((card) => card.id === bike.id);
    assert.equal(edited.title, "Idler bike");
    assert.equal(edited.description, "Shorter note");
    assert.equal(edited.image.src, "/bench/high-pivot-mountain-bike.webp");
    assert.equal((await store.list()).length, 3);
  });
});
