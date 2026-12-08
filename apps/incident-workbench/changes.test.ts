import { test } from "node:test";
import assert from "node:assert/strict";
import { commit, readSnapshot } from "./changes";
import { seed } from "./seed";
import { recording } from "./recording";
import { telemetry, sampleLimit } from "./domain";

test("older demos regain the rollout at its original time without replacing saved work", () => {
  const now = Date.UTC(2026, 11, 8);
  const demo = seed(now);
  const spike = demo.incidents[0]!;
  const opening = demo.recent.find(
    (event) =>
      event.at === spike.created &&
      event.openings.some((o) => o.incidentId === spike.id),
  )!;
  const extra: typeof opening = {
    at: now,
    observation: {
      device: "custom",
      version: "1",
      signal: { kind: "log", line: "user event" },
    },
    openings: [],
  };
  const workspace = {
    incidents: [{ ...spike, owner: "Sam Patel" }, ...demo.incidents.slice(1)],
    rules: demo.rules.slice(1),
    recent: [opening, extra],
  };
  const restored = readSnapshot({ revision: 7, workspace });
  assert.equal(restored.revision, 7);
  const { samples, ...saved } = restored.workspace;
  assert.deepEqual(saved, workspace);
  assert.equal(recording(restored.workspace).anchor, spike.created);
  assert.equal(samples?.length, demo.samples!.length + 1);
  assert.deepEqual(samples?.at(-1)?.observation, extra.observation);
  assert.deepEqual(readSnapshot(restored), restored);

  const partial = { ...workspace, samples: telemetry(workspace) };
  assert.deepEqual(readSnapshot({ revision: 7, workspace: partial }), restored);

  const full = {
    ...workspace,
    samples: Array(sampleLimit).fill(partial.samples[1]),
  };
  assert.deepEqual(
    readSnapshot({ revision: 7, workspace: full }).workspace,
    full,
  );
});

test("a matching ticket ID alone never adds demo readings", () => {
  const demo = seed(Date.UTC(2026, 11, 8));
  const workspace = {
    incidents: [demo.incidents[0]],
    rules: demo.rules,
    recent: [],
  };
  assert.equal(
    readSnapshot({ revision: 0, workspace }).workspace.samples,
    undefined,
  );
});

test("saved flat workspaces retain reports, ownership and unknown historical outcomes", () => {
  const w = seed(Date.now());
  const closed = w.incidents.find((i) => i.status === "Resolved");
  assert.ok(closed);
  const legacy = { ...closed, resolution: undefined };
  const old = JSON.parse(
    JSON.stringify({
      revision: 11,
      workspace: {
        rules: [{ ...w.rules[0], parentId: undefined, autoResolve: undefined }],
        incidents: [legacy],
      },
    }),
  );
  const restored = readSnapshot(old);
  assert.equal(restored.revision, 11);
  assert.deepEqual(restored.workspace.incidents, [
    { ...closed, resolution: "Unspecified" },
  ]);
  assert.equal(restored.workspace.rules[0]?.parentId, null);
  assert.deepEqual(readSnapshot(restored), restored);
});
test("reject orphan rules, reparenting and contradictory outcomes at the write boundary", () => {
  const snapshot = { revision: 0, workspace: seed(Date.now()) };
  const root = snapshot.workspace.rules.find((r) => r.id === "restart");
  assert.ok(root);
  const save = (id: string, parentId: string) =>
    commit(
      snapshot,
      { kind: "rule", rule: { ...root, id, parentId, name: "Example" } },
      Date.now(),
    );
  assert.throws(() => save("new", "missing"), /existing parent/);
  assert.throws(() => save(root.id, "restart-config"), /cannot change parents/);
  assert.throws(
    () =>
      commit(
        snapshot,
        {
          kind: "triage",
          ids: [snapshot.workspace.incidents[0]!.id],
          patch: { status: "New", resolution: "Fixed" },
          note: "",
        },
        Date.now(),
      ),
    /Only resolved/,
  );
});

test("condition-only snapshots keep independent check revisions and reject partially migrated rules", () => {
  const workspace = seed(Date.UTC(2026, 11, 8));
  const rules = workspace.rules.map(
    ({ description: _description, referenceSql: _sql, ...rule }) => rule,
  );
  const saved = {
    revision: 12,
    checkRevision: 8,
    workspace: { ...workspace, rules },
  };
  const migrated = readSnapshot(saved);
  assert.equal(migrated.checkRevision, 8);
  assert.deepEqual(migrated.workspace.incidents, workspace.incidents);
  assert.deepEqual(readSnapshot(migrated), migrated);

  const first = rules[0];
  assert.ok(first);
  for (const partial of [
    { ...first, description: "Preserve my description" },
    { ...first, referenceSql: "SELECT id FROM observations" },
    workspace.rules[0],
  ]) {
    assert.throws(() =>
      readSnapshot({
        ...saved,
        workspace: { ...workspace, rules: [partial, ...rules.slice(1)] },
      }),
    );
  }
});
