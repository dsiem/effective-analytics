import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { Schema } from "effect";
import { PipelineSnapshot } from "./pipeline-export";
import { delta } from "./rule-results";
import { runSnapshotReferences } from "./rule-sql";

const Actual = Schema.Struct({
  snapshotSha256: Schema.String,
  rules: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      matches: Schema.Array(Schema.Int),
    }),
  ),
});

export function snapshotSha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function unique(values: readonly (string | number)[], label: string) {
  if (new Set(values).size !== values.length)
    throw Error(`Duplicate ${label}.`);
}

export async function checkPipeline(
  snapshotText: string,
  input: unknown,
  selected: readonly string[] = [],
) {
  const snapshot = Schema.decodeUnknownSync(PipelineSnapshot)(
    JSON.parse(snapshotText),
    { onExcessProperty: "error" },
  );
  const actual = Schema.decodeUnknownSync(Actual)(input, {
    onExcessProperty: "error",
  });
  const fingerprint = snapshotSha256(snapshotText);
  if (actual.snapshotSha256 !== fingerprint)
    throw Error(
      "Snapshot fingerprint mismatch. Replay the exact exported snapshot.",
    );
  unique(
    snapshot.rules.map((rule) => rule.id),
    "snapshot rule ID",
  );
  unique(
    actual.rules.map((rule) => rule.id),
    "actual rule ID",
  );
  unique(selected, "selected rule ID");
  if (snapshot.observations.some((row, id) => row.id !== id))
    throw Error("Observation IDs must be contiguous and ordered from zero.");
  for (const rule of snapshot.rules) {
    if (!rule.id || !rule.referenceSql.trim() || rule.familyVersion < 1)
      throw Error("Invalid exported rule.");
  }
  for (const id of selected) {
    if (!snapshot.rules.some((rule) => rule.id === id))
      throw Error(`Unknown selected rule ${id}.`);
  }
  const rules = snapshot.rules.filter(
    (rule) => selected.length === 0 || selected.includes(rule.id),
  );
  if (rules.length === 0)
    throw Error("No published rules with reference SQL to check.");
  const expected = new Set(rules.map((rule) => rule.id));
  for (const rule of actual.rules) {
    if (!expected.has(rule.id))
      throw Error(`Unexpected actual rule ${rule.id}.`);
    unique(rule.matches, `observation ID for ${rule.id}`);
    if (rule.matches.some((id) => id < 0 || id >= snapshot.observations.length))
      throw Error(`Unknown observation ID for ${rule.id}.`);
  }
  for (const id of expected) {
    if (!actual.rules.some((rule) => rule.id === id))
      throw Error(
        `Missing actual rule ${id}; use an empty matches array for zero matches.`,
      );
  }
  const supplied = new Map(actual.rules.map((rule) => [rule.id, rule.matches]));
  const results = (await runSnapshotReferences({ ...snapshot, rules })).map(
    (reference) => {
      const matches = supplied.get(reference.id);
      if (!matches) throw Error(`Missing actual rule ${reference.id}.`);
      const difference = delta(reference.matches, matches);
      return {
        id: reference.id,
        error: reference.error,
        reference: reference.matches,
        missing: reference.error ? null : difference.removed,
        extra: reference.error ? null : difference.added,
      };
    },
  );
  return {
    snapshotSha256: fingerprint,
    ok: results.every(
      (rule) =>
        rule.error === null &&
        rule.missing?.length === 0 &&
        rule.extra?.length === 0,
    ),
    rules: results,
  };
}

async function main(args: readonly string[]) {
  const [snapshotPath, actualPath, ...flags] = args;
  if (
    !snapshotPath ||
    !actualPath ||
    flags.length % 2 !== 0 ||
    flags.some((value, i) => i % 2 === 0 && value !== "--rule")
  ) {
    throw Error(
      "Usage: node --import tsx pipeline-check.ts snapshot.json actual.json [--rule ID ...]",
    );
  }
  const [snapshot, actual] = await Promise.all([
    readFile(snapshotPath, "utf8"),
    readFile(actualPath, "utf8"),
  ]);
  const result = await checkPipeline(
    snapshot,
    JSON.parse(actual),
    flags.filter((_, i) => i % 2 === 1),
  );
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  process.exitCode = result.ok ? 0 : 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    process.stderr.write(
      (error instanceof Error ? error.message : String(error)) + "\n",
    );
    process.exitCode = 2;
  });
}
