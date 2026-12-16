import { finalStepDocument, FINAL_STEP_SEED_ID, ensureDocumentFinalStep } from "./final-step.js";
import { blankIntroJob } from "./intro.js";
import { blankRender } from "./projects.js";
import { benchProjects } from "../src/notes.js";

// Recorded in schema_seeds. Once this row exists, projects are never inserted again.
export const BENCH_SEED_ID = "bench-starter-projects";

// Stable ids so a later edit or delete can be told apart from "not seeded yet".
export const BENCH_PROJECT_IDS = {
  ekranoplan: "b1000001-b001-4001-8001-000000000001",
  "high-pivot-mountain-bike": "b1000002-b002-4002-8002-000000000002",
  jetboard: "b1000003-b003-4003-8003-000000000003",
  "lawn-robot": "b1000004-b004-4004-8004-000000000004",
};

const ORIGIN = Date.parse("2026-01-01T00:00:00.000Z");

export const PROJECTS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  document JSONB NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`;

export const SEEDS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS schema_seeds (
  id TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`;

export function starterProjectDocs() {
  const cards = benchProjects;
  return cards.map((card, index) => {
    const id = BENCH_PROJECT_IDS[card.id];
    if (!id) throw new Error(`Missing starter id for ${card.id}`);
    // Newest first matches the order of the static cards (ekranoplan, then the bike, jetboard, lawn robot).
    const updatedAt = new Date(ORIGIN + (cards.length - index) * 1000).toISOString();
    return {
      id,
      slug: card.id,
      title: card.title,
      description: card.description,
      status: "preview",
      cover: {
        src: card.image.src,
        alt: card.image.alt,
        width: card.image.width,
        height: card.image.height,
      },
      intro: null,
      ending: null,
      steps: [finalStepDocument(id)],
      introJob: blankIntroJob(),
      render: blankRender(),
      createdAt: updatedAt,
      updatedAt,
      version: 1,
    };
  });
}

// Already-seeded means insert nothing, including projects the owner has deleted.
// Otherwise insert only ids that are not already stored, and do not touch those rows.
export function projectsToInsert(alreadySeeded, docs, existingIds) {
  if (alreadySeeded) return [];
  const seen = existingIds instanceof Set ? existingIds : new Set(existingIds);
  return docs.filter((doc) => !seen.has(doc.id));
}

export function benchSeedStatement(docs = starterProjectDocs()) {
  if (!docs.length) throw new Error("The bench seed has no projects.");
  const params = [BENCH_SEED_ID];
  const tuples = docs.map((doc) => {
    const start = params.length + 1;
    params.push(doc.id, JSON.stringify(doc), doc.version || 1, doc.updatedAt);
    return `($${start}::text, $${start + 1}::jsonb, $${start + 2}::int, $${start + 3}::timestamptz)`;
  });
  const sql = `
WITH claim AS (
  INSERT INTO schema_seeds (id)
  VALUES ($1)
  ON CONFLICT (id) DO NOTHING
  RETURNING id
)
INSERT INTO projects (id, document, version, updated_at)
SELECT v.id, v.document, v.version, v.updated_at
FROM (VALUES ${tuples.join(", ")}) AS v(id, document, version, updated_at)
WHERE EXISTS (SELECT 1 FROM claim)
ON CONFLICT (id) DO NOTHING
RETURNING id`.trim();
  return { sql, params };
}

// Runs from the Postgres store's first connection, beside the projects table.
// The claim row and the inserts commit together. A second run inserts nothing.
export async function ensureSchemaAndSeed(query) {
  await query.query(PROJECTS_TABLE_SQL);
  await query.query(SEEDS_TABLE_SQL);
  const statement = benchSeedStatement();
  await query.query(statement.sql, statement.params);
  await applyFinalStepMigration(query);
}

// One schema_seeds row. The first connection appends Final step on projects that lack it.
// A later connection sees the row and leaves every project alone.
export async function applyFinalStepMigration(query) {
  const claimed = await query.query(
    `INSERT INTO schema_seeds (id) VALUES ($1) ON CONFLICT (id) DO NOTHING RETURNING id`,
    [FINAL_STEP_SEED_ID],
  );
  if (!claimed?.length) return { updated: [] };
  const rows = await query.query(`SELECT id, document FROM projects`);
  const updated = [];
  for (const row of rows || []) {
    const doc = typeof row.document === "string" ? JSON.parse(row.document) : row.document;
    if (!doc?.id) doc.id = row.id;
    const pinned = ensureDocumentFinalStep(doc);
    if (pinned === doc) continue;
    await query.query(
      `UPDATE projects SET document = $2::jsonb, version = version + 1, updated_at = now() WHERE id = $1`,
      [row.id, JSON.stringify(pinned)],
    );
    updated.push(row.id);
  }
  return { updated };
}

export async function seedBenchProjects(store) {
  const inserted = await store.claimSeed(BENCH_SEED_ID, starterProjectDocs());
  return { inserted };
}
