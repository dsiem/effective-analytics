import { Schema } from "effect";

const ids = Schema.Array(Schema.Int);
const RuleRun = Schema.Struct({
  id: Schema.String,
  error: Schema.NullOr(Schema.String),
  matches: ids,
  missing: Schema.NullOr(ids),
  extra: Schema.NullOr(ids),
  pipelineOnError: Schema.optionalKey(ids),
});
export type RuleRun = typeof RuleRun.Type;

export const RuleResult = Schema.Struct({
  ...RuleRun.fields,
  previous: Schema.optionalKey(Schema.NullOr(RuleRun)),
});
export type RuleResult = typeof RuleResult.Type;

export const Outcome = Schema.Union([Schema.String, Schema.Array(RuleResult)]);
export type Outcome = typeof Outcome.Type;

export function pipelineIds(result: RuleRun): number[] | null {
  if (result.pipelineOnError) return [...result.pipelineOnError];
  if (!result.missing || !result.extra) return null;
  const missing = new Set(result.missing);
  return [
    ...result.matches.filter((id) => !missing.has(id)),
    ...result.extra,
  ].sort((a, b) => a - b);
}

export function delta(before: readonly number[], after: readonly number[]) {
  const oldIds = new Set(before);
  const newIds = new Set(after);
  const added = [...newIds].filter((id) => !oldIds.has(id));
  const removed = [...oldIds].filter((id) => !newIds.has(id));
  return { added, removed, common: newIds.size - added.length };
}
