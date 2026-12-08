import { PGlite, types } from "@electric-sql/pglite";
import { delta, type RuleResult, type RuleRun } from "./rule-results";
import { observationRows, type PipelineSnapshot } from "./pipeline-export";
import {
  lineage,
  pipelineMatches,
  telemetry,
  type Rule,
  type Workspace,
} from "./domain";

async function load(db: PGlite, rows: PipelineSnapshot["observations"]) {
  await db.exec(`
    CREATE TABLE observations (
      id integer PRIMARY KEY, at_ms float8 NOT NULL, device text NOT NULL,
      version text NOT NULL, metric text, value float8, previous float8, line text
    );
    CREATE ROLE reader;
    GRANT SELECT ON observations TO reader;
    REVOKE EXECUTE ON FUNCTION pg_catalog.set_config(text, text, boolean) FROM PUBLIC;
  `);
  await db.query(
    "INSERT INTO observations SELECT * FROM jsonb_populate_recordset(NULL::observations, $1::jsonb)",
    [JSON.stringify(rows)],
  );
  // Without the revoke above, a SELECT can restore the original superuser.
  await db.exec("SET SESSION AUTHORIZATION reader");
}

const integers = new Set<number>([types.INT2, types.INT4, types.INT8]);

async function instances(db: PGlite, sql: string, count: number) {
  await db.exec("BEGIN READ ONLY");
  try {
    // The prepared cursor accepts one query and bounds even an accidental cross join.
    await db.query("DECLARE hits NO SCROLL CURSOR FOR " + sql);
    const { fields } = await db.query("FETCH FORWARD 0 FROM hits");
    const column = fields[0];
    if (
      fields.length !== 1 ||
      column?.name !== "id" ||
      !integers.has(column.dataTypeID)
    )
      throw Error("Return one integer column named id.");
    const { rows } = await db.query<{ id: unknown }>(
      `FETCH FORWARD ${count + 1} FROM hits`,
    );
    const matches = new Set<number>();
    for (const row of rows) {
      const id = typeof row.id === "bigint" ? Number(row.id) : row.id;
      if (
        typeof id !== "number" ||
        !Number.isInteger(id) ||
        id < 0 ||
        id >= count
      )
        throw Error(`Unknown observation id ${String(id)}.`);
      if (matches.has(id))
        throw Error(
          `Duplicate observation id ${id}. Return each instance once.`,
        );
      matches.add(id);
    }
    return [...matches].sort((a, b) => a - b);
  } finally {
    await db.exec("ROLLBACK");
  }
}

async function evaluate(
  db: PGlite,
  count: number,
  rules: readonly Pick<Rule, "id" | "referenceSql">[],
  pipeline: Map<string, number[]>,
): Promise<RuleRun[]> {
  const results: RuleRun[] = [];
  for (const { id, referenceSql } of rules) {
    const actual = pipeline.get(id);
    try {
      if (!referenceSql) throw Error("Add reference SQL to find instances.");
      const matches = await instances(db, referenceSql, count);
      const difference = actual && delta(matches, actual);
      results.push({
        id,
        error: null,
        matches,
        missing: difference?.removed ?? null,
        extra: difference?.added ?? null,
      });
    } catch (error) {
      results.push({
        id,
        error: error instanceof Error ? error.message : String(error),
        matches: [],
        missing: null,
        extra: null,
        ...(actual && { pipelineOnError: actual }),
      });
    }
  }
  return results;
}

export async function runSnapshotReferences(
  snapshot: PipelineSnapshot,
): Promise<RuleRun[]> {
  const db = await PGlite.create();
  try {
    await load(db, snapshot.observations);
    return await evaluate(
      db,
      snapshot.observations.length,
      snapshot.rules,
      new Map(),
    );
  } finally {
    await db.close();
  }
}

export async function runReferences(
  workspace: Workspace,
  id: string | null,
  baseline?: readonly Rule[],
): Promise<readonly RuleResult[]> {
  const samples = telemetry(workspace);
  const db = await PGlite.create();
  try {
    await load(db, observationRows(samples));
    if (!baseline) {
      const rules = workspace.rules.filter(
        (rule) => id === null || id === rule.id,
      );
      return await evaluate(
        db,
        samples.length,
        rules,
        pipelineMatches(workspace),
      );
    }

    if (id === null) throw Error("Choose a rule family to compare.");
    const root = lineage(workspace.rules, id)[0];
    if (!root) throw Error("Unknown rule family.");
    const family = workspace.rules.filter(
      (rule) => lineage(workspace.rules, rule.id)[0]?.id === root.id,
    );
    const run = (rules: readonly Rule[]) =>
      evaluate(
        db,
        samples.length,
        rules,
        pipelineMatches({ ...workspace, rules, samples }),
      );
    const previous = new Map((await run(baseline)).map((r) => [r.id, r]));
    return (await run(family)).map((result) => ({
      ...result,
      previous: previous.get(result.id) ?? null,
    }));
  } finally {
    await db.close();
  }
}
