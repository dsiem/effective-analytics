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
    version: "",
  };
  const candidates = [
    current,
    { ...sample, id: "device", device: "device-a", ruleId: null },
    { ...sample, id: "rule", device: "device-b", ruleId: "rule-a" },
    { ...sample, id: "unrelated", device: "device-b", ruleId: null },
  ];
  assert.deepEqual(
    relatedIncidents(current, candidates).map((i) => i.incident.id),
    ["device", "rule"],
  );
  assert.deepEqual(
    relatedIncidents({ ...current, device: "", ruleId: null }, candidates),
    [],
  );
});

test("a shared version connects different devices only within an hour of opening", () => {
  const current = {
    ...sample,
    device: "a",
    ruleId: "latency",
    version: "4.8.2",
  };
  const other = { ...current, device: "b", ruleId: "cpu" };
  const hour = 60 * 60_000;
  const matches = relatedIncidents(current, [
    { ...other, id: "before", created: current.created - hour },
    { ...other, id: "after", created: current.created + hour - 1 },
    { ...other, id: "too late", created: current.created + hour + 1 },
    { ...other, id: "different version", version: "4.8.1" },
    { ...other, id: "unknown", version: "" },
  ]);
  assert.deepEqual(
    matches.map(({ incident, matches }) => [incident.id, matches]),
    [
      ["after", ["Same version 4.8.2"]],
      ["before", ["Same version 4.8.2"]],
    ],
  );
});

test("the five suggestions favour nearby openings, then shared details and time proximity", () => {
  const current = {
    ...sample,
    device: "a",
    ruleId: "latency",
    version: "4.8.2",
  };
  const other = { ...current, device: "b", ruleId: "cpu" };
  const at = (minutes: number) => current.created + minutes * 60_000;
  const matches = relatedIncidents(current, [
    { ...current, id: "old", created: at(-500) },
    { ...other, id: "near", created: at(2) },
    { ...other, id: "nearer", created: at(-1) },
    { ...current, id: "all", created: at(50) },
    { ...other, id: "device", device: "a", created: at(10) },
    { ...other, id: "rule", ruleId: "latency", created: at(20) },
  ]);
  assert.deepEqual(
    matches.map((item) => item.incident.id),
    ["all", "device", "rule", "nearer", "near"],
  );
  assert.deepEqual(matches[0]?.matches, [
    "Same device",
    "Same rule",
    "Same version 4.8.2",
  ]);
});
