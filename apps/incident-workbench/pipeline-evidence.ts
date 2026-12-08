import { Schema as S } from "effect";
import type { PipelineSnapshot } from "./pipeline-export.ts";

const text = S.String.check(S.isPattern(/\S/));
const ids = S.Array(S.Int);
const identity = {
  id: text,
  familyId: text,
  familyVersion: S.Int,
  reference: ids,
};
const result = S.Union([
  S.Struct({ ...identity, error: S.Null, missing: ids, extra: ids }),
  S.Struct({ ...identity, error: text, missing: S.Null, extra: S.Null }),
]);
type Result = typeof result.Type;
const Check = S.Struct({
  snapshotSha256: text,
  job: text,
  revision: text,
  scope: S.Union([S.Literal("all"), S.Array(text)]),
  ok: S.Boolean,
  rules: S.Array(result),
});
export const PipelineCheck = S.Struct({
  ...Check.fields,
  at: S.Finite,
  observations: S.Int,
  exportedRules: S.Int,
});
export type PipelineCheck = typeof PipelineCheck.Type;

export function unique(values: readonly (string | number)[], label: string) {
  if (new Set(values).size !== values.length)
    throw Error(`Duplicate ${label}.`);
}

export function comparisonLabel(rule: Result) {
  if (rule.error !== null) return "Reference SQL error";
  if (rule.missing.length || rule.extra.length)
    return `${rule.missing.length} missing · ${rule.extra.length} extra`;
  return rule.reference.length
    ? `Agreement on ${rule.reference.length} opening${rule.reference.length === 1 ? "" : "s"}`
    : "No positive examples";
}

export function importCheck(
  json: string,
  id: string,
  snapshot: PipelineSnapshot,
  fingerprint: string,
  at: number,
): PipelineCheck {
  let check: typeof Check.Type;
  try {
    check = S.decodeUnknownSync(Check)(JSON.parse(json), {
      onExcessProperty: "error",
    });
  } catch {
    throw Error(
      "Paste the complete checker JSON produced with --job and --revision.",
    );
  }
  if (check.snapshotSha256 !== fingerprint)
    throw Error(
      "The snapshot fingerprint differs from the current export. Download a fresh snapshot and replay the job.",
    );
  const exported = new Map(snapshot.rules.map((r) => [r.id, r]));
  const scope = check.scope === "all" ? [...exported.keys()] : check.scope;
  unique(scope, "scope rule");
  const pending = new Set(scope);
  if (!pending.has(id)) throw Error("Choose a rule included in this check.");
  const observations = snapshot.observations.length;
  let ok = true;
  for (const rule of check.rules) {
    const expected = exported.get(rule.id);
    if (
      !pending.delete(rule.id) ||
      !expected ||
      expected.familyId !== rule.familyId ||
      expected.familyVersion !== rule.familyVersion
    )
      throw Error(`Invalid scope or published family version for ${rule.id}.`);
    const { reference, missing, extra, error } = rule;
    for (const list of [reference, missing ?? [], extra ?? []]) {
      unique(list, "observation ID");
      if (list.some((n) => n < 0 || n >= observations))
        throw Error(`Unknown observation ID for ${rule.id}.`);
    }
    const matches = new Set(reference);
    if (error !== null) {
      if (reference.length)
        throw Error("A failed query cannot supply reference matches.");
      ok = false;
    } else {
      if (
        missing.some((n) => !matches.has(n)) ||
        extra.some((n) => matches.has(n))
      )
        throw Error(`Inconsistent differences for ${rule.id}.`);
      if (missing.length || extra.length) ok = false;
    }
  }
  if (pending.size || check.ok !== ok)
    throw Error("Incomplete scope or inconsistent checker status.");
  return {
    ...check,
    job: check.job.trim(),
    revision: check.revision.trim(),
    at,
    observations,
    exportedRules: exported.size,
  };
}
