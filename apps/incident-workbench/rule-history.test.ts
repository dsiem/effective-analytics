import assert from "node:assert/strict";
import { test } from "node:test";
import { commit, readSnapshot, type Change, type Snapshot } from "./changes";
import { ingest, liveRules, versions, type Rule } from "./domain";

const root: Rule = {
  id: "restart",
  parentId: null,
  name: "Restart",
  description: "The device logs a restart.",
  referenceSql:
    "SELECT id FROM observations WHERE strpos(lower(line), 'restart') > 0",
  condition: { kind: "log", pattern: "restart" },
  enabled: true,
  severity: "Medium",
  autoResolve: null,
};
const child: Rule = {
  ...root,
  id: "planned",
  name: "Planned restart",
  parentId: root.id,
  description:
    "The same device also logs a change within ten minutes of the restart.",
  referenceSql: `SELECT r.id FROM observations r WHERE strpos(lower(r.line), 'restart') > 0
    AND EXISTS (SELECT 1 FROM observations s WHERE s.device = r.device
      AND abs(s.at_ms - r.at_ms) <= 600000 AND strpos(lower(s.line), 'change') > 0)`,
  condition: { kind: "log", pattern: "change" },
  autoResolve: "Expected behavior",
};

function initial(...rules: Rule[]): Snapshot {
  return { revision: 0, workspace: { rules, incidents: [], recent: [] } };
}
function save(snapshot: Snapshot, rule: Rule) {
  return commit(snapshot, { kind: "rule", rule }, snapshot.revision + 1);
}
function review(
  snapshot: Snapshot,
  version: number,
  action: Extract<Change, { kind: "review" }>["action"],
  reviewer = "Sam",
  note = "",
  id = root.id,
) {
  return commit(
    snapshot,
    { kind: "review", id, version, action, reviewer, note },
    snapshot.revision + 1,
  );
}
function publish(snapshot: Snapshot, version: number) {
  return review(review(snapshot, version, "submit"), version, "publish");
}
function log(line: string, device = "west") {
  return { device, version: "1", signal: { kind: "log", line } } as const;
}

test("new definitions stay out of detection until the exact submitted version is published", () => {
  const draft = save(initial(), {
    ...root,
    enabled: false,
    condition: null,
    referenceSql: null,
  });
  assert.equal(draft.workspace.rules[0]?.enabled, true);
  assert.deepEqual(liveRules(draft.workspace), []);
  assert.throws(() => review(draft, 1, "publish"), /unavailable/);
  const submitted = review(draft, 1, "submit", "");
  assert.throws(() => review(submitted, 1, "submit"), /unavailable/);
  assert.throws(() => review(submitted, 1, "publish"), /root rule/);
  assert.throws(
    () => review(submitted, 1, "changes", " ", "Explain timing"),
    /reviewer/,
  );
  assert.throws(
    () => review(submitted, 1, "changes", "Sam", " "),
    /requested changes/,
  );
  const returned = review(submitted, 1, "changes", " Sam ", " Add SQL ");
  assert.throws(() => review(returned, 1, "publish"), /unavailable/);
  const next = save(returned, root);
  assert.deepEqual(liveRules(next.workspace), []);
  assert.equal(ingest(next.workspace, log("restart"), 10).incidents.length, 0);
  assert.throws(() => review(next, 1, "publish"), /latest/);
  const published = publish(next, 2);
  assert.throws(
    () => review(published, 2, "changes", "Sam", "Revise"),
    /unavailable/,
  );
  const restored = readSnapshot(JSON.parse(JSON.stringify(published)));
  assert.deepEqual(liveRules(restored.workspace), [root]);
  const history = versions(restored.workspace, root.id);
  assert.deepEqual(
    history.map((v) => [v.number, v.at, v.published]),
    [
      [1, 1, false],
      [2, 4, true],
    ],
  );
  assert.deepEqual(history[0]?.reviews.at(-1), {
    action: "changes",
    reviewer: "Sam",
    note: "Add SQL",
    at: 3,
  });
  assert.equal(history[0]?.rules[0]?.condition, null);
  assert.match(
    ingest(restored.workspace, log("restart"), 10).incidents[0]!.description,
    /restart v2/,
  );
});

test("a child edit versions its family alone and only connected demo matchers run", () => {
  const other = { ...root, id: "other", name: "Other" };
  const base = initial(root, other);
  const partial = save(base, { ...child, condition: null });
  assert.deepEqual(
    versions(partial.workspace, child.id),
    versions(partial.workspace, root.id),
  );
  assert.deepEqual(versions(partial.workspace, child.id)[0]?.rules, [root]);
  assert.equal(versions(partial.workspace, other.id).length, 1);
  const published = review(
    review(partial, 2, "submit"),
    2,
    "publish",
    "Sam",
    "",
    child.id,
  );
  assert.deepEqual(
    new Set(liveRules(published.workspace).map((r) => r.id)),
    new Set([root.id, other.id]),
  );
  const nested = save(published, {
    ...child,
    id: "nested",
    name: "Nested",
    parentId: child.id,
  });
  const released = publish(nested, 3);
  assert.ok(!liveRules(released.workspace).some((r) => r.id === "nested"));
  assert.equal(versions(nested.workspace, root.id)[1]?.published, true);
  assert.deepEqual(versions(nested.workspace, "unknown"), []);
});

test("legacy openings keep their published family for late context while current pauses apply immediately", () => {
  const before = ingest(initial(root, child).workspace, log("restart"), 1);
  const legacy = {
    ...before,
    rules: before.rules.map(
      ({ description: _description, referenceSql: _sql, ...rule }) => rule,
    ),
    recent: before.recent.map((event) => ({
      ...event,
      openings: event.openings.map(
        ({ familyVersion: _version, ...opening }) => opening,
      ),
    })),
  };
  const migrated = readSnapshot({ revision: 0, workspace: legacy });
  assert.deepEqual(
    versions(migrated.workspace, root.id).map((v) => [
      v.number,
      v.at,
      v.published,
    ]),
    [[1, null, true]],
  );
  const toggle = { kind: "toggleRule", id: child.id } as const;
  const paused = commit(migrated, toggle, 2);
  const edited = save(paused, {
    ...child,
    condition: { kind: "log", pattern: "rollout" },
  });
  assert.equal(
    edited.workspace.rules.find((r) => r.id === child.id)?.enabled,
    false,
  );
  assert.deepEqual(
    liveRules(edited.workspace).find((r) => r.id === child.id)?.condition,
    child.condition,
  );
  const published = publish(edited, 2);
  assert.equal(
    ingest(published.workspace, log("change"), 5).incidents[0]?.ruleId,
    root.id,
  );
  const resumed = commit(published, toggle, 6);
  assert.equal(versions(resumed.workspace, root.id).length, 2);
  const both = ingest(resumed.workspace, log("restart"), 7);
  const oldContext = ingest(both, log("change"), 8);
  assert.deepEqual(
    oldContext.incidents.map((i) => i.ruleId),
    [root.id, child.id],
  );
  assert.match(oldContext.incidents[1]!.history[0]!.text, /restart v1/);
  const newContext = ingest(oldContext, log("rollout"), 9);
  assert.equal(newContext.incidents[0]?.ruleId, child.id);
  assert.match(newContext.incidents[0]!.history[0]!.text, /restart v2/);
});

test("engineering reports pin published SQL independently of review, replay and later releases", () => {
  const draft = save(initial(), { ...root, condition: null });
  const change = {
    kind: "implementation",
    id: root.id,
    version: 1,
    engineer: " Lee ",
    release: { pipeline: "shared-job", revision: "abc", evidence: "" },
  } as const;
  assert.throws(() => commit(draft, change, 1), /published/);
  const published = publish(draft, 1);
  assert.throws(
    () => commit(published, { ...change, engineer: " " }, 2),
    /engineer/,
  );
  assert.throws(
    () =>
      commit(
        published,
        { ...change, release: { ...change.release, revision: " " } },
        2,
      ),
    /revision/,
  );
  const next = save(published, {
    ...root,
    condition: null,
    description: "Revised",
  });
  const recorded = readSnapshot(
    JSON.parse(JSON.stringify(commit(next, change, 5))),
  );
  assert.deepEqual(recorded.workspace.implementations, [
    {
      id: root.id,
      version: 1,
      engineer: "Lee",
      release: change.release,
      at: 5,
    },
  ]);
  assert.deepEqual(
    versions(recorded.workspace, root.id),
    versions(next.workspace, root.id),
  );
  assert.deepEqual(
    ingest(recorded.workspace, log("restart"), 10).incidents,
    [],
  );
  const updated = publish(recorded, 2);
  assert.throws(() => commit(updated, change, 8), /published/);
  const withdrawn = commit(updated, { ...change, release: null }, 9);
  assert.equal(withdrawn.workspace.implementations?.length, 2);
  assert.throws(
    () => commit(withdrawn, { ...change, release: null }, 10),
    /withdrawn/,
  );
});
