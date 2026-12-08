import assert from "node:assert/strict";
import { test } from "node:test";
import type { Rule, Workspace } from "./domain";
import { delta, pipelineIds } from "./rule-results";
import { runReferences } from "./rule-sql";
import { readSnapshot } from "./changes";
import { seed } from "./seed";

function rule(
  id: string,
  referenceSql: string | null,
  condition: Rule["condition"] = null,
): Rule {
  return {
    id,
    name: id,
    description: "Find a restart.",
    referenceSql,
    condition,
    enabled: false,
    severity: "Low",
    autoResolve: null,
    parentId: null,
  };
}

function workspace(rules: Rule[]): Workspace {
  const source = { device: "a'b", version: "2" };
  return {
    rules,
    recent: [],
    incidents: [],
    samples: [
      {
        at: 1,
        observation: { ...source, signal: { kind: "log", line: "restart" } },
        incidentIds: [],
      },
      {
        at: 1,
        observation: { ...source, signal: { kind: "log", line: "retry" } },
        incidentIds: [],
      },
      {
        at: 2,
        observation: {
          ...source,
          signal: { kind: "metric", metric: "CPU", previous: 10, value: 30 },
        },
        incidentIds: [],
      },
    ],
  };
}

test("every demo pipeline task finds the same instances as its reference SQL", async () => {
  const demo = seed(Date.UTC(2026, 0, 1));
  const results = await runReferences(demo, null);
  assert.equal(results.length, demo.rules.length);
  for (const result of results) {
    assert.equal(result.error, null, result.id);
    assert.ok(result.matches.length > 0, result.id);
    assert.deepEqual(result.missing, [], result.id);
    assert.deepEqual(result.extra, [], result.id);
  }
});

test("reference queries find sequences before implementation and compare exact instances across rules", async () => {
  const restart = rule(
    "restart",
    "SELECT id FROM observations WHERE line = 'restart'",
    { kind: "log", pattern: "restart" },
  );
  const results = await runReferences(
    workspace([
      rule("draft", null),
      rule(
        "sequence",
        `
      WITH rises AS (
        SELECT * FROM observations WHERE metric = 'CPU' AND value > previous
      )
      SELECT o.id FROM observations o JOIN rises r USING (device, version)
      WHERE o.line = 'restart' AND r.at_ms > o.at_ms;
    `,
      ),
      restart,
      {
        ...restart,
        id: "different",
        referenceSql: "SELECT id FROM observations WHERE line = 'retry'",
      },
    ]),
    null,
  );
  assert.match(results[0]!.error!, /reference SQL/);
  assert.deepEqual(results.slice(1), [
    { id: "sequence", error: null, matches: [0], missing: null, extra: null },
    { id: "restart", error: null, matches: [0], missing: [], extra: [] },
    { id: "different", error: null, matches: [1], missing: [1], extra: [0] },
  ]);
});

test("bad output and unsafe statements fail per rule without changing later results", async () => {
  const invalid = [
    "SELECT device FROM observations WHERE false",
    "SELECT line AS id FROM observations WHERE false",
    "SELECT id, id FROM observations",
    "SELECT NULL::integer AS id",
    "SELECT 3 AS id",
    "SELECT 0 AS id FROM observations",
    "SELECT id FROM observations; DELETE FROM observations",
    "WITH removed AS (DELETE FROM observations RETURNING id) SELECT id FROM removed",
    "SELECT 0 AS id WHERE set_config('session_authorization', 'postgres', true) IS NOT NULL",
  ];
  const results = await runReferences(
    workspace([
      ...invalid.map((sql, i) => rule(String(i), sql)),
      rule("valid", "SELECT id FROM observations ORDER BY id DESC"),
    ]),
    null,
  );
  for (const result of results.slice(0, -1)) {
    assert.ok(result.error, invalid[Number(result.id)]);
    assert.equal(result.missing, null);
  }
  assert.deepEqual(results.at(-1), {
    id: "valid",
    error: null,
    matches: [0, 1, 2],
    missing: null,
    extra: null,
  });
});

test("one selected rule can return no matches", async () => {
  const results = await runReferences(
    workspace([
      rule("other", null),
      rule("empty", "SELECT id FROM observations WHERE false"),
    ]),
    "empty",
  );
  assert.deepEqual(results, [
    { id: "empty", error: null, matches: [], missing: null, extra: null },
  ]);
});

test("family comparisons replay both versions on one snapshot, including unchanged descendants and new siblings", async () => {
  const restart = rule(
    "root",
    "SELECT id FROM observations WHERE line = 'restart'",
    { kind: "log", pattern: "restart" },
  );
  const retry = rule(
    "root",
    "SELECT id FROM observations WHERE line = 'retry'",
    { kind: "log", pattern: "retry" },
  );
  const child = {
    ...rule("child", restart.referenceSql, {
      kind: "above",
      metric: "CPU",
      value: 20,
    }),
    parentId: "root",
  };
  const sibling = {
    ...child,
    id: "new",
    referenceSql: "SELECT unknown FROM observations",
  };
  const results = await runReferences(
    workspace([retry, rule("other", null), child, sibling]),
    "child",
    [restart, child],
  );
  assert.deepEqual(
    results.map((r) => r.id),
    ["root", "child", "new"],
  );
  const [parent, descendant, added] = results;
  assert.ok(parent?.previous && descendant?.previous && added);
  assert.deepEqual(delta(parent.previous.matches, parent.matches), {
    added: [1],
    removed: [0],
    common: 0,
  });
  assert.deepEqual(delta(descendant.previous.matches, descendant.matches), {
    added: [],
    removed: [],
    common: 1,
  });
  assert.deepEqual(pipelineIds(descendant.previous), [0]);
  assert.deepEqual(pipelineIds(descendant), [1]);
  assert.deepEqual(descendant.missing, [0]);
  assert.deepEqual(descendant.extra, [1]);
  assert.equal(added.previous, null);
  assert.ok(added.error);
  assert.equal(added.missing, null);
  assert.deepEqual(pipelineIds(added), [1]);
});

test("a broken historical query leaves current SQL and an empty historical pipeline distinguishable", async () => {
  const [result] = await runReferences(
    workspace([rule("root", "SELECT id FROM observations")]),
    "root",
    [rule("root", "invalid SQL", { kind: "log", pattern: "absent" })],
  );
  assert.ok(result?.previous?.error);
  assert.deepEqual(pipelineIds(result.previous), []);
  assert.equal(result.error, null);
  assert.deepEqual(result.matches, [0, 1, 2]);
  assert.equal(pipelineIds(result), null);
});

test("migrated SQL preserves nested windows and remains independent on reload", async () => {
  const demo = seed(Date.UTC(2026, 0, 1));
  const rules = demo.rules.map(
    ({ description: _description, referenceSql: _sql, ...rule }) => rule,
  );
  const snapshot = readSnapshot({ revision: 7, workspace: { ...demo, rules } });
  for (const result of await runReferences(snapshot.workspace, null)) {
    assert.equal(result.error, null, result.id);
    assert.ok(result.matches.length > 0, result.id);
    assert.deepEqual(result.missing, [], result.id);
    assert.deepEqual(result.extra, [], result.id);
  }
  const edited = {
    ...snapshot,
    workspace: {
      ...snapshot.workspace,
      rules: snapshot.workspace.rules.map((rule) => ({
        ...rule,
        referenceSql: "SELECT id FROM observations WHERE false",
      })),
    },
  };
  assert.deepEqual(readSnapshot(edited), edited);
});
