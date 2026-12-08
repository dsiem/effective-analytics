import assert from "node:assert/strict";
import { test } from "node:test";
import { commit, readSnapshot, type Snapshot } from "./changes";
import { versions, type RuleExampleInput, type Sample } from "./domain";
import { expectationResults, replayExample } from "./rule-examples";
import { classificationImpact } from "./rule-impact";
import { runReferences } from "./rule-sql";
import { seed } from "./seed";

function log(device: string, minutes: number, line: string): Sample {
  return {
    at: minutes * 60000,
    incidentIds: [],
    observation: { device, version: "1", signal: { kind: "log", line } },
  };
}
const example: RuleExampleInput = {
  name: "Timing of planned restarts",
  incident: "",
  filters: {},
  notes: "Only earlier changes explain these restarts.",
  pins: [],
  revision: 0,
  samples: [
    log("a", 0, "configuration changed"),
    log("a", 5, "app restarted"),
    log("b", 5, "app restarted"),
    log("b", 10, "configuration changed"),
  ],
  expected: [
    { index: 1, match: true },
    { index: 2, match: false },
  ],
};
const initial: Snapshot = { revision: 0, workspace: seed(1800000000000) };
const child = initial.workspace.rules.find((r) => r.id === "restart-config")!;
const rule = {
  ...child,
  referenceSql: `SELECT r.id FROM observations r WHERE r.line='app restarted'
  AND EXISTS (SELECT 1 FROM observations c WHERE c.device=r.device
    AND c.line='configuration changed' AND c.at_ms BETWEEN r.at_ms-600000 AND r.at_ms-1)`,
};

test("a frozen counterexample catches a late change after the source rows expire", async () => {
  const saved = commit(initial, { kind: "rule", rule, example }, 1);
  const snapshot = readSnapshot(
    JSON.parse(
      JSON.stringify({
        ...saved,
        workspace: {
          ...saved.workspace,
          incidents: [],
          samples: [],
          recent: [],
        },
      }),
    ),
  );
  const w = snapshot.workspace;
  const frozen = replayExample(w, "restart", saved.revision);
  const [before, after] = versions(w, rule.id);
  const outcome = await runReferences(
    { ...w, samples: frozen.samples },
    rule.id,
    before!.rules,
  );
  const result = outcome.find((r) => r.id === rule.id)!;
  assert.deepEqual(
    expectationResults(frozen, result.previous).map((r) => r.passed),
    [true, false],
  );
  assert.deepEqual(
    expectationResults(frozen, result).map((r) => r.passed),
    [true, true],
  );
  assert.deepEqual(
    expectationResults(frozen, {
      ...result,
      error: "SQL error",
      matches: [],
    }).map((r) => r.passed),
    [null, null],
  );
  const impact = classificationImpact(before!.rules, after!.rules, outcome);
  assert.deepEqual(
    impact?.changes.map((c) => [c.id, c.before?.id, c.after?.id]),
    [[2, rule.id, "restart"]],
  );
  const check = { exampleId: frozen.id, baseline: 1, outcome };
  assert.throws(
    () =>
      commit(
        snapshot,
        {
          kind: "review",
          id: rule.id,
          version: 2,
          action: "submit",
          reviewer: "Sam",
          note: "",
          check: { ...check, outcome: [result] },
        },
        2,
      ),
    /missing rule results/,
  );
  const submitted = commit(
    snapshot,
    {
      kind: "review",
      id: rule.id,
      version: 2,
      action: "submit",
      reviewer: "Sam",
      note: "",
      check,
    },
    2,
  );
  const newer = commit(
    submitted,
    { kind: "rule", rule: { ...rule, name: "Newer name" } },
    3,
  );
  assert.deepEqual(
    versions(readSnapshot(newer).workspace, rule.id)[1]?.reviews[0]?.check,
    check,
  );
  assert.equal(replayExample(newer.workspace, rule.id, frozen.id).version, 2);
  assert.throws(
    () => replayExample(newer.workspace, "cpu", frozen.id),
    /family/,
  );
});

test("reject ambiguous labels and keep context-only investigations out of SQL replay", () => {
  for (const expected of [
    [],
    [{ index: 4, match: false }],
    [
      { index: 1, match: true },
      { index: 1, match: false },
    ],
  ])
    assert.throws(
      () =>
        commit(
          initial,
          { kind: "rule", rule, example: { ...example, expected } },
          1,
        ),
      /Label|distinct/,
    );
  const saved = commit(
    initial,
    { kind: "rule", rule, example: { ...example, samples: [], expected: [] } },
    1,
  );
  assert.throws(
    () => replayExample(saved.workspace, rule.id, saved.revision),
    /context only/,
  );
});

test("a retained comparison keeps the original readings with the decision", () => {
  const saved = commit(initial, { kind: "rule", rule }, 1);
  const review = {
    kind: "review",
    id: rule.id,
    version: 2,
    action: "submit",
    reviewer: "",
    note: "",
  } as const;
  const result = {
    id: rule.id,
    error: null,
    matches: [0],
    missing: null,
    extra: null,
  };
  const submitted = commit(
    saved,
    { ...review, check: { baseline: null, outcome: [result] } },
    2,
  );
  const archived = versions(
    { ...submitted.workspace, samples: [] },
    rule.id,
  ).at(-1)?.reviews[0]?.check;
  assert.deepEqual(archived?.samples?.[0], initial.workspace.samples?.[0]);
  assert.throws(
    () =>
      commit(
        saved,
        {
          ...review,
          check: {
            baseline: null,
            outcome: [{ ...result, matches: [999999] }],
          },
        },
        2,
      ),
    /unknown observation/,
  );
});
