import assert from "node:assert/strict";
import { test } from "node:test";
import type { Rule } from "./domain";
import {
  classificationImpact,
  classifications,
  impactGroups,
} from "./rule-impact";
import type { RuleRun } from "./rule-results";

const root: Rule = {
  id: "root",
  name: "Root",
  description: "",
  referenceSql: "SELECT id FROM observations",
  parentId: null,
  severity: "High",
  autoResolve: null,
  enabled: true,
  condition: null,
};
const hit = (id: string, matches = [0]): RuleRun => ({
  id,
  matches,
  error: null,
  missing: null,
  extra: null,
});

test("unchanged matches expose severity and automatic resolution changes", () => {
  const after: Rule = {
    ...root,
    severity: "Low",
    autoResolve: "Expected behavior",
  };
  const impact = classificationImpact(
    [root],
    [after],
    [{ ...hit(root.id), previous: hit(root.id) }],
  );
  assert.equal(impact?.changes.length, 1);
  assert.equal(impact?.changes[0]?.before?.severity, "High");
  assert.equal(impact?.changes[0]?.after?.autoResolve, "Expected behavior");
});

test("matching children override parents and sibling severity selects the winner", () => {
  const child: Rule = {
    ...root,
    id: "child",
    parentId: root.id,
    severity: "Low",
  };
  const sibling: Rule = { ...child, id: "sibling", severity: "Medium" };
  assert.equal(
    classifications([root, child], [hit(root.id), hit(child.id)])?.get(0)?.id,
    child.id,
  );
  assert.equal(
    classifications(
      [root, child, sibling],
      [hit(root.id), hit(child.id), hit(sibling.id)],
    )?.get(0)?.id,
    sibling.id,
  );
  assert.equal(
    classifications([root, child], [hit(root.id, []), hit(child.id)])?.size,
    0,
  );
});

test("missing and failed checks cannot be reported as zero impact", () => {
  assert.equal(classificationImpact([root], [root], []), null);
  assert.equal(
    classificationImpact(
      [root],
      [root],
      [{ ...hit(root.id), error: "Invalid SQL", previous: hit(root.id) }],
    ),
    null,
  );
  assert.deepEqual(
    classificationImpact(
      [root],
      [root],
      [{ ...hit(root.id, []), previous: hit(root.id, []) }],
    )?.changes,
    [],
  );
});

test("new and removed matches show opening and disappearing outcomes", () => {
  const impact = classificationImpact(
    [root],
    [root],
    [{ ...hit(root.id, [1]), previous: hit(root.id, [0]) }],
  );
  assert.deepEqual(
    impact?.changes.map((row) => [
      row.id,
      row.before?.id ?? null,
      row.after?.id ?? null,
    ]),
    [
      [0, "root", null],
      [1, null, "root"],
    ],
  );
});

test("equal severity uses depth then rule ID, independent of definition order", () => {
  const a: Rule = { ...root, id: "a", parentId: root.id };
  const b: Rule = { ...a, id: "b" };
  const deep: Rule = { ...b, id: "deep", parentId: b.id };
  assert.equal(
    classifications([root, b, a], [hit(root.id), hit(b.id), hit(a.id)])?.get(0)
      ?.id,
    "a",
  );
  assert.equal(
    classifications(
      [root, a, b, deep],
      [hit(root.id), hit(a.id), hit(b.id), hit(deep.id)],
    )?.get(0)?.id,
    "deep",
  );
});

test("adding a matching child shows its policy override while unchanged policy is empty", () => {
  const child: Rule = {
    ...root,
    id: "child",
    parentId: root.id,
    severity: "Low",
  };
  const results = [
    { ...hit(root.id), previous: hit(root.id) },
    { ...hit(child.id), previous: null },
  ];
  assert.equal(
    classificationImpact([root], [root, child], results)?.changes[0]?.after?.id,
    child.id,
  );
  assert.deepEqual(
    classificationImpact(
      [root],
      [root],
      [{ ...hit(root.id), previous: hit(root.id) }],
    )?.changes,
    [],
  );
  assert.equal(
    classificationImpact(
      [root, child],
      [root],
      [{ ...hit(root.id), previous: hit(root.id) }],
    ),
    null,
  );
});

test("impact drilldowns expose critical losses even when aggregate counts cancel", () => {
  const critical: Rule = { ...root, severity: "Critical" };
  const planned: Rule = { ...root, autoResolve: "Expected behavior" };
  assert.deepEqual(
    impactGroups([
      { id: 3, before: critical, after: planned },
      { id: 4, before: planned, after: critical },
      { id: 5, before: root, after: null },
      { id: 6, before: null, after: root },
    ]),
    [
      ["New openings", [6]],
      ["Removed openings", [5]],
      ["Newly critical", [4]],
      ["No longer critical", [3]],
      ["New automatic resolutions", [3]],
      ["From automatic resolution to triage", [4]],
    ],
  );
});
