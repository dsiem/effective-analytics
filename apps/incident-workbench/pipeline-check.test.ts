import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { Schema } from "effect";
import type { Rule, Workspace } from "./domain";
import { checkPipeline, snapshotSha256 } from "./pipeline-check";
import { pipelineExport, PipelineSnapshot } from "./pipeline-export";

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
    const run = () =>
      spawnSync(
        process.execPath,
        ["--import", "tsx", "pipeline-check.ts", snapshotPath, actualPath],
        { cwd: import.meta.dirname, encoding: "utf8" },
      );
    const passed = run();
    assert.equal(passed.status, 0, passed.stderr);
    assert.equal(JSON.parse(passed.stdout).ok, true);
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
