import type { Change } from "./changes";
import { Result, Schema } from "effect";
import {
  metrics,
  lineage,
  type Workspace,
  type Observation,
  Resolution,
  RuleExampleInput,
  Severity,
  type Rule,
} from "./domain";

export const signals = [...metrics, "Log"] as const;
export const RuleDraft = Schema.Struct({
  example: Schema.optionalKey(
    Schema.Struct({
      input: Schema.Struct({
        ...RuleExampleInput.fields,
        name: Schema.String,
      }),
      offset: Schema.Int,
    }),
  ),
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  referenceSql: Schema.String,
  parentId: Schema.NullOr(Schema.String),
  autoResolve: Schema.NullOr(Resolution),
  severity: Severity,
});
export type RuleDraft = typeof RuleDraft.Type;
export const ObservationDraft = Schema.Struct({
  kind: Schema.Literal("observation"),
  signal: Schema.Literals(signals),
  value: Schema.String,
  log: Schema.String,
  device: Schema.String,
  version: Schema.String,
  previous: Schema.String,
});
export type ObservationDraft = typeof ObservationDraft.Type;
export function newRule(rule?: Rule, parentId?: string): RuleDraft {
  return {
    id: rule?.id ?? "",
    name: rule?.name ?? "",
    description: rule?.description ?? "",
    referenceSql: rule?.referenceSql ?? "",
    parentId: rule ? rule.parentId : parentId || null,
    autoResolve: rule?.autoResolve ?? null,
    severity: rule?.severity ?? "Medium",
  };
}

export function newObservation(): ObservationDraft {
  return {
    kind: "observation",
    device: "edge-17",
    version: "4.8.2",
    signal: "CPU",
    previous: "62",
    value: "96",
    log: "",
  };
}

function ruleId(name: string, rules: readonly Rule[]) {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 64)
      .replace(/^-|-$/g, "") || "rule";
  let id = base;
  for (let i = 2; id === "manual" || rules.some((rule) => rule.id === id); i++)
    id = base + "-" + i;
  return id;
}

export type SaveRule = Extract<Change, { kind: "rule" }>;

export function prepareRule(draft: RuleDraft, workspace: Workspace) {
  const stored = workspace.rules.find((rule) => rule.id === draft.id);
  const parent = draft.parentId
    ? lineage(workspace.rules, draft.parentId).at(-1)
    : undefined;
  const change = (): Result.Result<SaveRule, string> => {
    const input = draft.example?.input;
    if (input && !input.name.trim())
      return Result.fail("Name the investigation example.");
    const description = draft.description.trim();
    const [firstLine = ""] = description.split(/\r?\n/, 1);
    const name = draft.name.trim() || firstLine.slice(0, 100).trim();
    if (
      workspace.rules.some(
        (rule) =>
          rule.id !== draft.id &&
          rule.name.toLowerCase() === name.toLowerCase(),
      )
    )
      return Result.fail("Another rule already uses this name.");
    if (!description)
      return Result.fail("Describe the event or sequence of events.");
    if (draft.parentId !== null && !parent)
      return Result.fail("Choose an existing parent rule.");
    const referenceSql = draft.referenceSql.trim() || null;
    const rule: Rule = {
      id: draft.id || ruleId(name, workspace.rules),
      name,
      description,
      referenceSql,
      parentId: draft.parentId,
      autoResolve: draft.autoResolve,
      severity: draft.severity,
      enabled: stored?.enabled ?? true,
      condition: referenceSql ? (stored?.condition ?? null) : null,
    };
    if (!input) return Result.succeed({ kind: "rule", rule });
    return Result.succeed({
      kind: "rule",
      rule,
      example: {
        ...input,
        name: input.name.trim(),
        samples: input.expected.length ? input.samples : [],
      },
    });
  };
  return { stored, parent, change: change() };
}

function reading(text: string, max: number) {
  const n = Number(text);
  return text.trim() && Number.isFinite(n) && n >= 0 && n <= max ? n : null;
}

export function prepareObservation(
  draft: ObservationDraft,
): Result.Result<Observation, string> {
  const source = { device: draft.device.trim(), version: draft.version.trim() };
  if (!source.device) return Result.fail("Enter a device name.");
  if (draft.signal === "Log") {
    return draft.log.trim()
      ? Result.succeed({ ...source, signal: { kind: "log", line: draft.log } })
      : Result.fail("Enter a log line.");
  }
  const max = draft.signal === "Latency" ? Infinity : 100;
  const previous = reading(draft.previous, max);
  const value = reading(draft.value, max);
  if (previous === null || value === null)
    return Result.fail(
      max === 100
        ? "Enter both readings as percentages from 0 to 100."
        : "Enter two nonnegative readings in milliseconds.",
    );
  return Result.succeed({
    ...source,
    signal: { kind: "metric", metric: draft.signal, previous, value },
  });
}
