import assert from "node:assert/strict";
import { test } from "node:test";
import { seed } from "./seed";
import { compareIncidents, relatedIncidents } from "./inbox-order";

const sample = seed(Date.now()).incidents[0];
if (!sample) throw new Error("Expected a seeded incident");

test("priority sorts by severity, then unassigned and new, with newest as a tie breaker", () => {
  const incidents = [
    {
      ...sample,
      id: "high",
      severity: "High" as const,
      owner: "",
      status: "New" as const,
    },
    {
      ...sample,
      id: "assigned",
      severity: "Critical" as const,
      owner: "Maya",
      status: "New" as const,
    },
    {
      ...sample,
      id: "triaged",
      severity: "Critical" as const,
      owner: "",
      status: "Triaged" as const,
    },
    {
      ...sample,
      id: "new",
      severity: "Critical" as const,
      owner: "",
      status: "New" as const,
    },
  ];
  assert.deepEqual(
    incidents.sort((a, b) => compareIncidents(a, b)).map((i) => i.id),
    ["new", "triaged", "assigned", "high"],
  );
});

test("related incidents share an identified device or source rule", () => {
  const current = {
    ...sample,
    id: "current",
    device: "device-a",
    ruleId: "rule-a",
  };
  const candidates = [
    current,
    { ...sample, id: "device", device: "device-a", ruleId: null },
    { ...sample, id: "rule", device: "device-b", ruleId: "rule-a" },
    { ...sample, id: "unrelated", device: "device-b", ruleId: null },
  ];
  assert.deepEqual(
    relatedIncidents(current, candidates).map((i) => i.id),
    ["device", "rule"],
  );
  assert.deepEqual(
    relatedIncidents({ ...current, device: "", ruleId: null }, candidates),
    [],
  );
});
