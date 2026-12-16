import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { FINAL_STEP_SEED_ID, ensureDocumentFinalStep } from "./final-step.js";
import { httpError } from "./http.js";

let override = null;
let cached = null;

export function setStoreForTests(store) {
  override = store;
  cached = null;
}

export function databaseUrl() {
  return (process.env.DATABASE_URL || process.env.POSTGRES_URL || "").trim();
}

export function getStore() {
  if (override) return override;
  if (!cached) cached = createStore();
  return cached;
}

function createStore() {
  const url = databaseUrl();
  if (url) return createPostgresStore(url);
  if (process.env.VERCEL) {
    throw httpError(500, "Projects storage is not configured.", { expose: true });
  }
  const dir = (process.env.DATA_DIR || "").trim() || join(process.cwd(), ".data");
  return createFileStore(join(dir, "projects.json"));
}

export function createFileStore(file) {
  let chain = Promise.resolve();

  function lock(fn) {
    const run = chain.then(fn, fn);
    chain = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  async function readAll() {
    let text;
    try {
      text = await readFile(file, "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") return [];
      throw error;
    }
    try {
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) throw new Error("not an array");
      return parsed;
    } catch {
      throw httpError(500, "Projects storage could not be read.", { expose: true });
    }
  }

  async function writeAll(projects) {
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(projects, null, 2));
    await rename(tmp, file);
  }

  const seedsFile = `${file}.seeds.json`;

  async function readSeeds() {
    let text;
    try {
      text = await readFile(seedsFile, "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") return {};
      throw error;
    }
    try {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not a map");
      return parsed;
    } catch {
      throw httpError(500, "Projects storage could not be read.", { expose: true });
    }
  }

  async function writeSeeds(seeds) {
    await mkdir(dirname(seedsFile), { recursive: true });
    const tmp = `${seedsFile}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(seeds, null, 2));
    await rename(tmp, seedsFile);
  }

  async function migrateFinalSteps(all) {
    const seeds = await readSeeds();
    if (seeds[FINAL_STEP_SEED_ID]) return all;
    let dirty = false;
    const next = all.map((doc) => {
      const pinned = ensureDocumentFinalStep(doc);
      if (pinned !== doc) dirty = true;
      return pinned;
    });
    if (dirty) await writeAll(next);
    seeds[FINAL_STEP_SEED_ID] = new Date().toISOString();
    await writeSeeds(seeds);
    return next;
  }

  return {
    kind: "file",
    async list() {
      return lock(async () => (await migrateFinalSteps(await readAll())).map((doc) => structuredClone(doc)));
    },
    async get(id) {
      return lock(async () => {
        const found = (await migrateFinalSteps(await readAll())).find((doc) => doc.id === id);
        return found ? structuredClone(found) : null;
      });
    },
    async insert(doc) {
      return lock(async () => {
        const all = await readAll();
        all.push(doc);
        await writeAll(all);
        return structuredClone(doc);
      });
    },
    async update(id, mutator) {
      return lock(async () => {
        const all = await migrateFinalSteps(await readAll());
        const index = all.findIndex((doc) => doc.id === id);
        if (index < 0) return null;
        const current = structuredClone(all[index]);
        let next;
        try {
          next = await mutator(current);
        } catch (error) {
          if (error?.skip) return null;
          throw error;
        }
        if (!next || typeof next !== "object") {
          throw new Error("Project update did not return a document.");
        }
        next.version = (all[index].version || 1) + 1;
        next.updatedAt = new Date().toISOString();
        all[index] = next;
        await writeAll(all);
        return structuredClone(next);
      });
    },
    async remove(id) {
      return lock(async () => {
        const all = await readAll();
        const next = all.filter((doc) => doc.id !== id);
        if (next.length === all.length) return false;
        await writeAll(next);
        return true;
      });
    },
    // One locked read-modify-write. Recording the seed after the inserts means a crash retries
    // only missing ids, and a seed that is already recorded inserts nothing.
    async claimSeed(seedId, docs) {
      const { projectsToInsert } = await import("./bench-seed.js");
      return lock(async () => {
        const seeds = await readSeeds();
        if (seeds[seedId]) return [];
        const all = await readAll();
        const inserting = projectsToInsert(
          false,
          docs,
          all.map((doc) => doc.id),
        );
        if (inserting.length) {
          for (const doc of inserting) all.push(structuredClone(doc));
          await writeAll(all);
        }
        seeds[seedId] = new Date().toISOString();
        await writeSeeds(seeds);
        return inserting.map((doc) => doc.id);
      });
    },
  };
}

function rowDocument(row) {
  const doc = typeof row.document === "string" ? JSON.parse(row.document) : row.document;
  doc.version = row.version;
  return doc;
}

export function createPostgresStore(url) {
  let sqlPromise;

  async function sql() {
    if (!sqlPromise) {
      sqlPromise = (async () => {
        try {
          const { neon } = await import("@neondatabase/serverless");
          const query = neon(url);
          const { ensureSchemaAndSeed } = await import("./bench-seed.js");
          await ensureSchemaAndSeed(query);
          return query;
        } catch (error) {
          sqlPromise = undefined;
          throw error;
        }
      })();
    }
    return sqlPromise;
  }

  return {
    kind: "postgres",
    async list() {
      const query = await sql();
      const rows = await query.query(
        `SELECT document, version FROM projects ORDER BY updated_at DESC`,
      );
      return rows.map(rowDocument);
    },
    async get(id) {
      const query = await sql();
      const rows = await query.query(`SELECT document, version FROM projects WHERE id = $1`, [id]);
      return rows.length ? rowDocument(rows[0]) : null;
    },
    async insert(doc) {
      const query = await sql();
      await query.query(
        `INSERT INTO projects (id, document, version, updated_at) VALUES ($1, $2::jsonb, $3, $4)`,
        [doc.id, JSON.stringify(doc), doc.version || 1, doc.updatedAt],
      );
      return structuredClone(doc);
    },
    async update(id, mutator) {
      const query = await sql();
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const current = await this.get(id);
        if (!current) return null;
        let next;
        try {
          next = await mutator(structuredClone(current));
        } catch (error) {
          if (error?.skip) return null;
          throw error;
        }
        if (!next || typeof next !== "object") {
          throw new Error("Project update did not return a document.");
        }
        next.version = current.version + 1;
        next.updatedAt = new Date().toISOString();
        const rows = await query.query(
          `UPDATE projects
           SET document = $1::jsonb, version = $2, updated_at = now()
           WHERE id = $3 AND version = $4
           RETURNING document, version`,
          [JSON.stringify(next), next.version, id, current.version],
        );
        if (rows.length) return rowDocument(rows[0]);
      }
      throw httpError(409, "The project was updated at the same time. Try again.");
    },
    async remove(id) {
      const query = await sql();
      const rows = await query.query(`DELETE FROM projects WHERE id = $1 RETURNING id`, [id]);
      return rows.length > 0;
    },
  };
}
