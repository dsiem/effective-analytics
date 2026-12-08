import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema as S } from "effect";
import { commit, readSnapshot, RequestBody, type Snapshot } from "./changes";
import type { Rule } from "./domain";

const root: Rule = {
  id: "restart",
  parentId: null,
  name: "Restart",
  description: "The device restarted.",
  referenceSql: "SELECT id FROM observations",
  condition: null,
  enabled: true,
  severity: "High",
  autoResolve: null,
};
const planned: Rule = {
  ...root,
  id: "planned",
  parentId: root.id,
  name: "Planned restart",
  severity: "Low",
  autoResolve: "Expected behavior",
};
const initial: Snapshot = {
  revision: 0,
  workspace: { rules: [root, planned], incidents: [], recent: [] },
};
const detection = {
  pipeline: "fleet",
  sourceId: "restart-42",
  jobRevision: "abc123",
  ruleId: planned.id,
  familyVersion: 1,
  occurredAt: 100,
  device: "edge-17",
  version: "4.8",
  evidence: "Restart followed a configuration change.",
};

function receive(snapshot: Snapshot, fields: Record<string, unknown> = {}) {
  const request = S.decodeUnknownSync(RequestBody)({
    revision: snapshot.revision,
    change: { kind: "detection", detection: { ...detection, ...fields } },
  });
  return commit(snapshot, request.change, 200);
}

test("late delivery uses the exact published policy and records event and receipt separately", () => {
  let snapshot = commit(
    initial,
    {
      kind: "rule",
      rule: {
        ...planned,
        name: "Renamed",
        severity: "High",
        autoResolve: null,
      },
    },
    110,
  );
  assert.throws(() => receive(snapshot, { familyVersion: 2 }), /published/);
  for (const action of ["submit", "publish"] as const) {
    snapshot = commit(
      snapshot,
      {
        kind: "review",
        id: root.id,
        version: 2,
        action,
        reviewer: "Sam",
        note: "",
      },
      120,
    );
  }
  const saved = readSnapshot(JSON.parse(JSON.stringify(receive(snapshot))));
  const ticket = saved.workspace.incidents[0]!;
  assert.equal(ticket.ruleId, planned.id);
  assert.equal(ticket.title, planned.name);
  assert.equal(ticket.severity, "Low");
  assert.equal(ticket.status, "Resolved");
  assert.equal(ticket.resolution, "Expected behavior");
  assert.equal(ticket.created, 100);
  assert.equal(ticket.description, detection.evidence);
  assert.equal(ticket.history[0]?.at, 200);
  assert.match(ticket.history[0]!.text, /abc123/);
  assert.deepEqual(ticket.detection, {
    pipeline: "fleet",
    sourceId: "restart-42",
    familyVersion: 1,
    jobRevision: "abc123",
  });
  assert.deepEqual(saved.workspace.recent, []);
  assert.equal(saved.workspace.implementations, undefined);
  const latest = receive(saved, { sourceId: "restart-43", familyVersion: 2 })
    .workspace.incidents[0]!;
  assert.equal(latest.status, "New");
  assert.equal(latest.severity, "High");
});

test("retries preserve manual triage and revision across reloads, even after a pause", () => {
  const opened = receive(initial);
  const id = opened.workspace.incidents[0]!.id;
  const triaged = commit(
    opened,
    {
      kind: "triage",
      ids: [id],
      patch: { status: "Investigating", severity: "Critical", owner: "Sam" },
      note: "Check rollout",
    },
    210,
  );
  const paused = commit(triaged, { kind: "toggleRule", id: root.id }, 220);
  const saved = readSnapshot(JSON.parse(JSON.stringify(paused)));
  assert.deepEqual(receive(saved), saved);
  assert.throws(() => receive(saved, { sourceId: "restart-43" }), /paused/);
  for (const change of [
    { evidence: "corrected" },
    { jobRevision: "new" },
    { familyVersion: 2 },
    { ruleId: root.id },
    { device: "other" },
    { version: "4.9" },
    { occurredAt: 101 },
  ])
    assert.throws(() => receive(saved, change), /already used.*INC-1001/);
  const other = receive(triaged, { pipeline: "other" });
  assert.deepEqual(
    other.workspace.incidents.map((i) => i.id),
    ["INC-1002", "INC-1001"],
  );
});

test("intake rejects unknown or description-only rules and incomplete provenance", () => {
  assert.throws(() => receive(initial, { ruleId: "unknown" }), /published/);
  assert.throws(() => receive(initial, { familyVersion: 99 }), /published/);
  assert.throws(
    () =>
      receive({
        ...initial,
        workspace: {
          ...initial.workspace,
          rules: [root, { ...planned, referenceSql: null }],
        },
      }),
    /reference SQL/,
  );
  for (const change of [
    { pipeline: " " },
    { sourceId: " padded" },
    { jobRevision: "" },
    { occurredAt: 1.5 },
    { occurredAt: 1e15 },
    { familyVersion: 0 },
    { evidence: " " },
  ])
    assert.throws(() => receive(initial, change));
});

test("late evidence appends once per delivery without replacing triage or attribution", () => {
  const opened = receive(initial);
  const triaged = commit(
    opened,
    {
      kind: "triage",
      ids: [opened.workspace.incidents[0]!.id],
      patch: { resolution: "Fixed", severity: "Critical", owner: "Sam" },
      note: "Confirmed recovery",
    },
    210,
  );
  const before = triaged.workspace.incidents[0]!;
  const update = {
    kind: "detectionEvidence",
    pipeline: detection.pipeline,
    sourceId: detection.sourceId,
    updateId: "recovery-1",
    evidence: "Device resumed reporting.",
  } as const;
  const send = (snapshot: Snapshot, fields: Record<string, unknown> = {}) =>
    commit(
      snapshot,
      S.decodeUnknownSync(RequestBody)({
        revision: snapshot.revision,
        change: { ...update, ...fields },
      }).change,
      220,
    );
  const first = send(triaged);
  assert.deepEqual(first.workspace.incidents, [
    {
      ...before,
      history: [
        {
          at: 220,
          actor: update.pipeline,
          detectionUpdateId: update.updateId,
          text: update.evidence,
        },
        ...before.history,
      ],
    },
  ]);
  const second = send(first, {
    updateId: "correction",
    evidence: "Recovery was temporary.",
  });
  const saved = readSnapshot(JSON.parse(JSON.stringify(second)));
  assert.equal(
    saved.workspace.incidents[0]!.history.length,
    before.history.length + 2,
  );
  assert.deepEqual(send(saved), saved);
  assert.deepEqual(receive(saved), saved);
  assert.throws(
    () => send(saved, { evidence: "Changed" }),
    /already used on INC-1001/,
  );
  assert.throws(() => send(saved, { pipeline: "unknown" }), /No detection/);
  assert.throws(() => send(saved, { sourceId: "unknown" }), /No detection/);
  assert.throws(() => send(saved, { updateId: " " }));
  assert.throws(() => send(saved, { evidence: " " }));
  const other = receive(saved, { sourceId: "restart-43" });
  const updated = send(other, {
    sourceId: "restart-43",
    evidence: "Other recovery",
  });
  assert.equal(
    updated.workspace.incidents[0]!.history[0]?.text,
    "Other recovery",
  );
  assert.deepEqual(
    updated.workspace.incidents[1],
    saved.workspace.incidents[0],
  );
});
