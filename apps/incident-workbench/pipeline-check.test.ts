import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { Schema } from "effect";
import { versions, type Rule, type Workspace } from "./domain";
import { handoff } from "./rule-pipeline";
import { checkPipeline, snapshotSha256 } from "./pipeline-check";
import {
  pipelineExport,
  PipelineSnapshot,
  exportFingerprint,
} from "./pipeline-export";
import { commit, readSnapshot } from "./changes";
import { comparisonLabel } from "./pipeline-evidence";

const root: Rule = {
  id: "root",
  name: "Restart",
  description: "Restart event",
  parentId: null,
  referenceSql: "SELECT id FROM observations WHERE line = 'restart'",
  condition: { kind: "log", pattern: "restart" },
  severity: "High",
  autoResolve: null,
  enabled: false,
};
const child: Rule = {
  ...root,
  id: "child",
  name: "Restart on a",
  parentId: "root",
  referenceSql:
    "SELECT id FROM observations WHERE line = 'restart' AND device = 'a'",
};
const workspace: Workspace = {
  rules: [
    root,
    child,
    {
      ...root,
      id: "other",
      name: "Other",
      condition: null,
      referenceSql: "SELECT id FROM observations WHERE false",
    },
  ],
  recent: [],
  incidents: [],
  samples: ["restart", "retry", "restart"].map((line, at) => ({
    at,
    observation: {
      device: at === 0 ? "a" : "b",
      version: "1",
      signal: { kind: "log", line },
    },
    incidentIds: [],
  })),
};
const snapshot = pipelineExport(workspace);
const actual = {
  snapshotSha256: snapshotSha256(snapshot),
  rules: [
    { id: "root", matches: [2, 0] },
    { id: "child", matches: [0] },
    { id: "other", matches: [] },
  ],
};

test("published family SQL checks independent pipeline IDs across families and descendants", async () => {
  const result = await checkPipeline(snapshot, actual);
  assert.equal(result.ok, true);
  assert.equal(result.rules.length, 3);
  const mismatch = await checkPipeline(
    snapshot,
    { ...actual, rules: [{ id: "root", matches: [1, 2] }] },
    ["root"],
  );
  assert.equal(mismatch.ok, false);
  assert.deepEqual(mismatch.rules[0]?.missing, [0]);
  assert.deepEqual(mismatch.rules[0]?.extra, [1]);
});

test("export freezes the published version while the workspace edits a newer family", () => {
  const edited: Workspace = {
    ...workspace,
    rules: workspace.rules.map((rule) =>
      rule.id === "root"
        ? { ...rule, referenceSql: "SELECT id FROM observations WHERE false" }
        : rule,
    ),
    ruleHistory: [
      {
        rootId: "root",
        at: 1,
        reviews: [],
        past: [
          {
            number: 1,
            at: null,
            rules: [root, child],
            reviews: [],
            published: true,
          },
        ],
      },
    ],
  };
  const result = Schema.decodeUnknownSync(PipelineSnapshot)(
    JSON.parse(pipelineExport(edited)),
  );
  assert.equal(
    result.rules.find((rule) => rule.id === "root")?.referenceSql,
    root.referenceSql,
  );
  assert.equal(
    result.rules.find((rule) => rule.id === "child")?.familyVersion,
    1,
  );
  assert.equal(result.observations[2]?.line, "restart");
  const unpublished = {
    ...workspace,
    ruleHistory: workspace.rules
      .filter((rule) => rule.parentId === null)
      .map((rule) => ({ rootId: rule.id, at: 1, reviews: [], past: [] })),
  };
  assert.deepEqual(
    Schema.decodeUnknownSync(PipelineSnapshot)(
      JSON.parse(pipelineExport(unpublished)),
    ).rules,
    [],
  );
});

test("fingerprint, scope and output validation reject incomplete or incompatible evidence", async () => {
  await assert.rejects(checkPipeline(snapshot + " ", actual), /fingerprint/);
  await assert.rejects(
    checkPipeline(snapshot, { ...actual, rules: [] }),
    /Missing actual/,
  );
  await assert.rejects(
    checkPipeline(snapshot, {
      ...actual,
      rules: [...actual.rules, actual.rules[0]],
    }),
    /Duplicate actual/,
  );
  await assert.rejects(
    checkPipeline(snapshot, actual, ["missing"]),
    /Unknown selected/,
  );
  await assert.rejects(
    checkPipeline(snapshot, actual, ["root", "root"]),
    /Duplicate selected/,
  );
  await assert.rejects(
    checkPipeline(snapshot, actual, ["root"]),
    /Unexpected actual/,
  );
  for (const matches of [[0, 0], [-1], [3], [0.5], ["0"]]) {
    await assert.rejects(
      checkPipeline(snapshot, { ...actual, rules: [{ id: "root", matches }] }, [
        "root",
      ]),
    );
  }
  const invalid = pipelineExport({
    ...workspace,
    rules: [{ ...root, referenceSql: "SELECT line AS id FROM observations" }],
  });
  const brokenSql = await checkPipeline(invalid, {
    snapshotSha256: snapshotSha256(invalid),
    rules: [{ id: "root", matches: [] }],
  });
  assert.equal(brokenSql.ok, false);
  assert.match(brokenSql.rules[0]!.error!, /integer column/);
  assert.equal(brokenSql.rules[0]?.missing, null);
});

test("CLI returns machine-readable differences and distinct failure statuses", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pipeline-check-"));
  const snapshotPath = join(dir, "snapshot.json");
  const actualPath = join(dir, "actual.json");
  try {
    await writeFile(snapshotPath, snapshot);
    await writeFile(actualPath, JSON.stringify(actual));
    const run = (...flags: string[]) =>
      spawnSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "pipeline-check.ts",
          snapshotPath,
          actualPath,
          ...flags,
        ],
        { cwd: import.meta.dirname, encoding: "utf8" },
      );
    const passed = run();
    assert.equal(passed.status, 0, passed.stderr);
    assert.equal(JSON.parse(passed.stdout).ok, true);
    assert.equal(run("--job", "collector").status, 2);
    const named = run("--job", "collector", "--revision", "r42");
    assert.equal(named.status, 0, named.stderr);
    const saved = commit(
      { revision: 1, workspace },
      {
        kind: "pipelineCheck",
        id: "child",
        json: named.stdout,
      },
      33,
      await exportFingerprint(workspace),
    );
    const restored = readSnapshot(JSON.parse(JSON.stringify(saved)));
    const check = restored.workspace.pipelineChecks![0]!;
    assert.equal(check.job, "collector");
    assert.equal(check.revision, "r42");
    assert.equal(check.at, 33);
    assert.equal(check.observations, 3);
    assert.equal(check.exportedRules, 3);
    assert.equal(check.scope, "all");
    assert.deepEqual(check.rules.map(comparisonLabel), [
      "Agreement on 2 openings",
      "Agreement on 1 opening",
      "No positive examples",
    ]);
    assert.equal(restored.workspace.implementations, undefined);
    assert.equal(
      await exportFingerprint(restored.workspace),
      actual.snapshotSha256,
    );
    await writeFile(
      actualPath,
      JSON.stringify({
        ...actual,
        rules: actual.rules.map((rule) => ({ ...rule, matches: [] })),
      }),
    );
    const failed = run();
    assert.equal(failed.status, 1, failed.stderr);
    assert.equal(JSON.parse(failed.stdout).ok, false);
    await writeFile(
      actualPath,
      JSON.stringify({ ...actual, snapshotSha256: "wrong" }),
    );
    const rejected = run();
    assert.equal(rejected.status, 2);
    assert.match(rejected.stderr, /fingerprint/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("imports retain mismatches, errors and exact scope independently of release reports", async () => {
  const job = { job: "shared", revision: "r1" };
  const failed = await checkPipeline(
    snapshot,
    {
      ...actual,
      rules: [{ id: "root", matches: [1, 2] }],
    },
    ["root"],
    job,
  );
  const initial = commit(
    { revision: 0, workspace },
    {
      kind: "implementation",
      id: "root",
      version: 1,
      engineer: "Sam",
      release: { pipeline: "shared", revision: "older", evidence: "notes" },
    },
    1,
  );
  const save = (input: unknown, id = "root", hash = actual.snapshotSha256) =>
    commit(
      initial,
      { kind: "pipelineCheck", id, json: JSON.stringify(input) },
      2,
      hash,
    );
  const saved = save(failed);
  assert.deepEqual(
    saved.workspace.implementations,
    initial.workspace.implementations,
  );
  const check = saved.workspace.pipelineChecks![0]!;
  assert.deepEqual(check.scope, ["root"]);
  assert.equal(check.exportedRules, 3);
  assert.equal(comparisonLabel(check.rules[0]!), "1 missing · 1 extra");
  const status = (w: Workspace, id: string, hash = actual.snapshotSha256) =>
    handoff(w, id, versions(w, id), hash).verification;
  assert.deepEqual(status(saved.workspace, "root"), [
    "1 missing · 1 extra",
    "v1 · shared · r1 · Different reported release",
  ]);
  assert.equal(status(saved.workspace, "child"), undefined);
  const draft = commit(
    saved,
    { kind: "rule", rule: { ...root, description: "Updated" } },
    3,
  );
  assert.equal(await exportFingerprint(draft.workspace), actual.snapshotSha256);
  assert.deepEqual(
    status(draft.workspace, "root"),
    status(saved.workspace, "root"),
  );
  const review = {
    kind: "review",
    id: "root",
    version: 2,
    reviewer: "Sam",
    note: "",
  } as const;
  const submitted = commit(draft, { ...review, action: "submit" }, 4);
  const published = commit(submitted, { ...review, action: "publish" }, 5);
  assert.equal(status(published.workspace, "root"), undefined);
  assert.deepEqual(
    published.workspace.pipelineChecks,
    saved.workspace.pipelineChecks,
  );
  const rule = failed.rules[0]!;
  const withRule = (patch: Partial<typeof rule>) => ({
    ...failed,
    rules: [{ ...rule, ...patch }],
  });
  const errored = save(
    withRule({ error: "bad SQL", reference: [], missing: null, extra: null }),
  );
  assert.equal(
    comparisonLabel(errored.workspace.pipelineChecks![0]!.rules[0]!),
    "Reference SQL error",
  );
  assert.throws(() => save(failed, "child"), /included/);
  const changed = await exportFingerprint({ ...workspace, samples: [] });
  assert.equal(status(saved.workspace, "root", changed)?.[0], "Older snapshot");
  assert.throws(() => save(failed, "root", changed), /fingerprint/);
  for (const invalid of [
    {},
    { ...failed, revision: "" },
    { ...failed, ok: true },
    { ...failed, scope: "all" },
    { ...failed, scope: ["root", "root"] },
    { ...failed, rules: [rule, rule] },
    withRule({ familyVersion: 2 }),
    withRule({ familyId: "other" }),
    withRule({ missing: [3] }),
    withRule({ missing: [1] }),
    withRule({ extra: [0] }),
    withRule({ reference: [0, 0] }),
    withRule({ error: "failed" }),
  ])
    assert.throws(() => save(invalid));
});
