import { test } from "node:test";
import assert from "node:assert/strict";
import { commit, readSnapshot } from "./changes";
import { emptyConclusion } from "./conclusion";
import { emptyDrafts, readDrafts } from "./handoff-drafts";
import { seed } from "./seed";

test("a conclusion follows the incident and rejects stale edits independently of other updates", () => {
  const snapshot = { revision: 3, workspace: seed(1_800_000_000_000) };
  const ticket = snapshot.workspace.incidents[0]!;
  const change = {
    kind: "conclusion",
    id: ticket.id,
    baseline: 0,
    actor: "Alex Rivera",
    conclusion: {
      ...emptyConclusion,
      hypothesis: "Check the rollout",
      contrary: "One device was already slow",
    },
  } as const;
  const saved = readSnapshot(commit(snapshot, change, 1_800_000_000_001));
  const updated = saved.workspace.incidents[0]!;
  assert.deepEqual(updated.conclusion, {
    revision: 4,
    value: change.conclusion,
  });
  assert.equal(updated.status, ticket.status);
  assert.equal(updated.history[0]?.actor, change.actor);
  assert.match(updated.history[0]!.text, /One device was already slow/);
  assert.throws(() => commit(saved, change, 2), /conclusion changed/);
  const unrelated = commit(
    saved,
    {
      kind: "triage",
      ids: [ticket.id],
      patch: {},
      note: "Shift change",
    },
    3,
  );
  const cleared = commit(
    unrelated,
    { ...change, baseline: 4, conclusion: emptyConclusion },
    4,
  );
  assert.equal(
    cleared.workspace.incidents[0]?.history[0]?.text,
    "Investigation conclusion cleared.",
  );
  assert.throws(() => commit(cleared, change, 5), /conclusion changed/);
});

test("adding conclusions preserves existing session handoff drafts", () => {
  const { conclusionDrafts, ...old } = {
    ...emptyDrafts(),
    omittedPins: [4],
    handoffNotes: { incident: "Check logs" },
  };
  const restored = readDrafts({ getItem: () => JSON.stringify(old) });
  assert.deepEqual(restored, { ...old, conclusionDrafts });
});
