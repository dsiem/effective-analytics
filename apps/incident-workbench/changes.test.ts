import { test } from "node:test";
import assert from "node:assert/strict";
import { commit, readSnapshot } from "./changes";
import { seed } from "./seed";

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
