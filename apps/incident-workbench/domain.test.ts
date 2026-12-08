import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema } from "effect";
import {
  Condition,
  Observation,
  Workspace,
  ingest,
  matches,
  lineage,
  report,
  telemetry,
  triage,
  type Rule,
} from "./domain";
import { seed } from "./seed";

test("ingestion rejects impossible percentages while latency and relative growth can exceed 100", () => {
  const validRule = Schema.is(Condition);
  assert.equal(validRule({ kind: "above", metric: "CPU", value: 100 }), false);
  assert.equal(
    validRule({ kind: "decrease", metric: "Latency", value: 120 }),
    false,
  );
  assert.ok(validRule({ kind: "increase", metric: "Memory", value: 120 }));
  const validEvent = Schema.is(Observation);
  const event = {
    device: "west",
    version: "",
    signal: { kind: "metric", metric: "Latency", value: 120, previous: 80 },
  };
  assert.ok(validEvent(event));
  assert.equal(
    validEvent({ ...event, signal: { ...event.signal, metric: "Memory" } }),
    false,
  );
  assert.equal(validEvent({ ...event, device: " " }), false);
});

test("metric thresholds are strict and scoped to the selected metric", () => {
  const reading = {
    kind: "metric",
    metric: "CPU",
    value: 90,
    previous: 82,
  } as const;
  assert.ok(matches({ kind: "above", metric: "CPU", value: 89 }, reading));
  assert.ok(matches({ kind: "below", metric: "CPU", value: 91 }, reading));
  assert.equal(
    matches({ kind: "above", metric: "CPU", value: 90 }, reading),
    false,
  );
  assert.equal(
    matches({ kind: "below", metric: "CPU", value: 90 }, reading),
    false,
  );
  assert.equal(
    matches({ kind: "above", metric: "Memory", value: 70 }, reading),
    false,
  );
});

test("changes include the exact relative boundary and require direction and a nonzero baseline", () => {
  const reading = {
    kind: "metric",
    metric: "Latency",
    value: 300,
    previous: 200,
  } as const;
  const rise = { kind: "increase", metric: "Latency", value: 50 } as const;
  assert.ok(matches(rise, reading));
  assert.ok(matches(rise, { ...reading, previous: 0.2, value: 0.3 }));
  assert.equal(matches(rise, { ...reading, value: 299 }), false);
  assert.equal(matches(rise, { ...reading, previous: 0 }), false);
  assert.equal(
    matches({ ...rise, value: 0 }, { ...reading, value: 200 }),
    false,
  );
  assert.equal(matches({ ...rise, kind: "decrease" }, reading), false);
  assert.ok(matches({ ...rise, kind: "decrease" }, { ...reading, value: 100 }));
});

test("one log opens a distinct incident per enabled match and captures the original evidence", () => {
  const rule: Rule = {
    parentId: null,
    autoResolve: null,
    description: "Match timeouts",
    referenceSql: "SELECT id FROM observations WHERE line LIKE '%[timeout]%'",
    id: "timeout",
    name: "Request timeout",
    severity: "High",
    enabled: true,
    condition: { kind: "log", pattern: "[timeout]" },
  };
  const workspace = {
    recent: [],
    incidents: [],
    rules: [
      rule,
      { ...rule, id: "paused", enabled: false },
      {
        ...rule,
        id: "sync",
        condition: { kind: "log", pattern: "sync" } as const,
      },
    ],
  };
  const observation = {
    device: "west",
    version: "2.1",
    signal: { kind: "log", line: "SYNC failed [Timeout]" },
  } as const;
  const { incidents } = ingest(workspace, observation, 20);
  assert.deepEqual(
    new Set(incidents.map((i) => i.ruleId)),
    new Set(["sync", "timeout"]),
  );
  assert.equal(new Set(incidents.map((i) => i.id)).size, 2);
  for (const incident of incidents) {
    assert.equal(incident.device, "west");
    assert.equal(incident.version, "2.1");
    assert.equal(incident.severity, "High");
    assert.equal(incident.status, "New");
    assert.ok(incident.description.includes(observation.signal.line));
  }
  assert.equal(
    ingest(
      workspace,
      { ...observation, signal: { kind: "log", line: "timeout" } },
      21,
    ).incidents.length,
    0,
  );
});

test("manual reports, bulk agent assignment, resolution and reopening retain context and notes", () => {
  const fields = {
    title: "Service offline",
    description: "A note\nwith two lines",
    device: "",
    version: "",
    severity: "Unrated",
    owner: "",
  } as const;
  let workspace: Workspace = { recent: [], incidents: [], rules: [] };
  for (const time of [1, 2, 3]) workspace = report(workspace, fields, time);
  const [first, second, other] = workspace.incidents;
  assert.ok(first && second && other);
  assert.equal(first.created, 3);
  assert.equal(first.ruleId, null);
  const assigned = triage(
    workspace,
    [first.id, second.id],
    { owner: "Triage Agent", status: "Investigating", severity: "High" },
    "Check network",
    4,
  );
  assert.deepEqual(assigned.incidents[2], other);
  for (const incident of assigned.incidents.slice(0, 2)) {
    assert.equal(incident.owner, "Triage Agent");
    assert.equal(incident.severity, "High");
    assert.equal(incident.status, "Investigating");
    assert.match(incident.history[0]!.text, /Check network/);
  }
  const done = triage(
    assigned,
    [first.id],
    { status: "Resolved", owner: "Maya Chen" },
    "Back online",
    5,
  );
  const reopened = triage(
    done,
    [first.id],
    { status: "Triaged", owner: "" },
    "Offline again",
    6,
  );
  assert.deepEqual(
    reopened.incidents[0]?.history.map((entry) => entry.at),
    [6, 5, 4, 3],
  );
  assert.equal(reopened.incidents[0]?.description, fields.description);
  assert.deepEqual(
    triage(reopened, [first.id], { status: "Triaged" }, "  ", 7),
    reopened,
  );
});

test("example data round-trips through the persisted schema and covers each rule", () => {
  const now = Date.UTC(2026, 11, 8);
  const workspace = seed(now);
  const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Workspace));
  assert.deepEqual(decode(JSON.stringify(workspace)), workspace);
  const { incidents, rules } = workspace;
  assert.equal(new Set(incidents.map((i) => i.id)).size, incidents.length);
  assert.ok(incidents.some((i) => i.ruleId === null));
  for (const rule of rules) {
    const matches = incidents.filter((i) => i.ruleId === rule.id);
    assert.ok(new Set(matches.map((i) => i.device)).size > 1);
    assert.ok(new Set(matches.map((i) => i.version)).size > 1);
  }
  assert.deepEqual(
    incidents,
    incidents.toSorted((a, b) => b.created - a.created),
  );
  assert.ok(
    incidents.every((i) =>
      i.history.every((entry) => entry.at >= i.created && entry.at <= now),
    ),
  );
  assert.throws(() =>
    decode(
      JSON.stringify({
        recent: [],
        incidents,
        rules: [{ ...rules[0], condition: { kind: "log", pattern: "   " } }],
      }),
    ),
  );
});

const restartRules: Workspace = {
  incidents: [],
  recent: [],
  rules: [
    {
      description: "root",
      referenceSql: "SELECT id FROM observations",
      id: "root",
      name: "App restart",
      condition: { kind: "log", pattern: "restart" },
      parentId: null,
      severity: "Medium",
      enabled: true,
      autoResolve: null,
    },
    {
      description: "expected",
      referenceSql: "SELECT id FROM observations",
      id: "expected",
      name: "Config rollout",
      condition: { kind: "log", pattern: "config" },
      parentId: "root",
      severity: "Low",
      enabled: true,
      autoResolve: "Expected behavior",
    },
    {
      description: "alert",
      referenceSql: "SELECT id FROM observations",
      id: "alert",
      name: "Security",
      condition: { kind: "log", pattern: "alert" },
      parentId: "root",
      severity: "Critical",
      enabled: true,
      autoResolve: null,
    },
    {
      description: "deep",
      referenceSql: "SELECT id FROM observations",
      id: "deep",
      name: "CPU spike during rollout",
      condition: { kind: "above", metric: "CPU", value: 80 },
      parentId: "expected",
      severity: "Critical",
      enabled: true,
      autoResolve: null,
    },
  ],
};

function log(workspace: Workspace, line: string, at: number, device = "west") {
  return ingest(
    workspace,
    { device, version: "2.1", signal: { kind: "log", line } },
    at,
  );
}
const tenMinutes = 600_000;

test("late context updates the same ticket and reopens automatic closures on escalation", () => {
  const start = log(restartRules, "app restart", 0);
  const id = start.incidents[0]!.id;
  const expected = log(start, "new config", 10);
  assert.equal(expected.incidents.length, 1);
  assert.equal(expected.incidents[0]?.status, "Resolved");
  assert.equal(expected.incidents[0]?.resolution, "Expected behavior");
  const assigned = triage(
    expected,
    [id],
    {
      owner: "Triage Agent",
      status: "Resolved",
      resolution: "Expected behavior",
    },
    "Check rollout",
    11,
  );
  const persisted = Schema.decodeUnknownSync(Schema.fromJsonString(Workspace))(
    JSON.stringify(assigned),
  );
  const escalated = log(persisted, "security alert", tenMinutes);
  assert.equal(escalated.incidents.length, 1);
  const ticket = escalated.incidents[0]!;
  assert.equal(ticket.id, id);
  assert.equal(ticket.created, 0);
  assert.equal(ticket.ruleId, "alert");
  assert.equal(ticket.status, "New");
  assert.equal(ticket.resolution, null);
  assert.equal(ticket.severity, "Critical");
  assert.equal(ticket.owner, "Triage Agent");
  assert.match(
    ticket.description,
    /app restart[\s\S]*new config[\s\S]*security alert/,
  );
  assert.ok(
    ticket.history.some((entry) => entry.text.includes("Check rollout")),
  );
  assert.match(ticket.history[0]!.text, /Reopened/);
  assert.deepEqual(
    telemetry(escalated).map((sample) => sample.incidentIds),
    [[id], [id], [id]],
  );
});

test("telemetry retains unmatched observations and only links tickets changed by that submission", () => {
  const first = log(restartRules, "restart", 1);
  const second = log(first, "restart", 2);
  const ids = second.incidents.map((i) => i.id);
  const changed = log(second, "alert", 3);
  const unchanged = log(changed, "another alert", 4);
  const expired = log(unchanged, "heartbeat", 3 * tenMinutes);
  assert.equal(expired.recent.length, 1);
  assert.deepEqual(
    telemetry(expired).map((sample) => sample.incidentIds),
    [[ids[1]], [ids[0]], ids, [], []],
  );
});

test("telemetry bootstraps old snapshots from recent openings and bounds history independently", () => {
  const { recent, incidents, rules } = log(restartRules, "restart", 0);
  let workspace: Workspace = { recent, incidents, rules };
  assert.deepEqual(telemetry(workspace)[0]?.incidentIds, [incidents[0]!.id]);
  for (let i = 1; i <= 2000; i++) {
    workspace = log(workspace, "heartbeat", i * 3 * tenMinutes);
  }
  const samples = telemetry(workspace);
  assert.equal(samples.length, 2000);
  assert.equal(samples[0]?.at, 3 * tenMinutes);
  assert.equal(samples.at(-1)?.at, 2000 * 3 * tenMinutes);
  assert.equal(workspace.incidents.length, 1);
});

test("the newest sample incident has a latency baseline, spike, recovery and comparable peers", () => {
  const now = Date.UTC(2026, 11, 8);
  const workspace = seed(now);
  const ticket = workspace.incidents[0]!;
  assert.equal(ticket.ruleId, "latency");
  const samples = telemetry(workspace);
  assert.deepEqual(
    samples,
    samples.toSorted((a, b) => a.at - b.at),
  );
  assert.ok(samples.at(-1)!.at <= now);
  const nearby = samples.filter(
    (s) => Math.abs(s.at - ticket.created) <= 5 * 60_000,
  );
  const readings = nearby.flatMap(({ observation: { device, signal } }) =>
    device === ticket.device &&
    signal.kind === "metric" &&
    signal.metric === "Latency"
      ? [signal.value]
      : [],
  );
  assert.ok(
    readings[0]! < 250 && Math.max(...readings) > 700 && readings.at(-1)! < 250,
  );
  assert.ok(nearby.some((s) => s.observation.version !== ticket.version));
  assert.deepEqual(
    nearby.flatMap((s) => s.incidentIds),
    [ticket.id],
  );
});

test("context also matches before the root, in the same log, and across the full anchored window", () => {
  const early = log(restartRules, "config", 0);
  assert.equal(early.incidents.length, 0);
  const opened = log(early, "restart", tenMinutes);
  assert.equal(opened.incidents[0]?.resolution, "Expected behavior");
  const competing = log(opened, "alert", tenMinutes + 1);
  const nested = ingest(
    competing,
    {
      device: "west",
      version: "2.2",
      signal: { kind: "metric", metric: "CPU", value: 95, previous: 60 },
    },
    2 * tenMinutes,
  );
  assert.equal(nested.incidents[0]?.ruleId, "deep");
  assert.equal(nested.incidents[0]?.version, "2.1");
  assert.match(nested.incidents[0]!.description, /95%/);
  const together = log(restartRules, "config alert restart", 0);
  assert.equal(together.incidents.length, 1);
  assert.equal(together.incidents[0]?.ruleId, "alert");
  assert.equal(log(together, "config", 1).incidents[0]?.ruleId, "alert");
});

test("missing, paused, cross-device and expired ancestors cannot qualify a child", () => {
  const paused = {
    ...restartRules,
    rules: restartRules.rules.map((r) => ({ ...r, enabled: r.id !== "root" })),
  };
  assert.equal(log(paused, "restart alert", 0).incidents.length, 0);
  const missing = ingest(
    log(restartRules, "restart", 0),
    {
      device: "west",
      version: "",
      signal: { kind: "metric", metric: "CPU", value: 99, previous: 80 },
    },
    1,
  );
  assert.equal(missing.incidents[0]?.ruleId, "root");
  const disabled = {
    ...missing,
    rules: missing.rules.map((r) => ({ ...r, enabled: r.id !== "expected" })),
  };
  assert.equal(log(disabled, "config", 2).incidents[0]?.ruleId, "root");
  assert.equal(log(missing, "config", 2, "east").incidents[0]?.ruleId, "root");
  assert.equal(
    log(missing, "alert", tenMinutes + 1).incidents[0]?.ruleId,
    "root",
  );
  const expired = log(
    log(restartRules, "config", 0),
    "restart",
    2 * tenMinutes + 1,
  );
  assert.equal(expired.incidents[0]?.ruleId, "root");
  assert.equal(expired.recent.length, 1);
});

test("ties use stable rule IDs and one context can qualify two independent root events", () => {
  const sibling = { ...restartRules.rules[2]!, id: "aaa" };
  for (const rules of [
    [sibling, ...restartRules.rules],
    [...restartRules.rules, sibling],
  ]) {
    const first = log({ ...restartRules, rules }, "restart", 0);
    const second = log(first, "restart", 1);
    const matched = log(second, "alert", 2);
    assert.deepEqual(
      matched.incidents.map((i) => i.ruleId),
      ["aaa", "aaa"],
    );
  }
  assert.deepEqual(
    lineage(restartRules.rules, "deep").map((r) => r.id),
    ["root", "expected", "deep"],
  );
  const cycle = restartRules.rules.map((r) =>
    r.id === "root" ? { ...r, parentId: "deep" } : r,
  );
  assert.deepEqual(lineage(cycle, "root"), []);
  assert.deepEqual(lineage(restartRules.rules, "missing"), []);
});

test("manual progress survives reclassification and resolution implies closure until reopened", () => {
  const opened = log(restartRules, "restart", 0);
  const ids = [opened.incidents[0]!.id];
  const active = triage(
    opened,
    ids,
    { status: "Investigating", severity: "High" },
    "Checking",
    1,
  );
  const contextual = log(active, "config", 2);
  assert.equal(contextual.incidents[0]?.status, "Investigating");
  assert.equal(contextual.incidents[0]?.severity, "High");
  const done = triage(contextual, ids, { resolution: "Duplicate" }, "", 3);
  assert.equal(done.incidents[0]?.status, "Resolved");
  const updated = log(done, "alert", 4);
  assert.equal(updated.incidents[0]?.status, "New");
  assert.equal(updated.incidents[0]?.resolution, null);
  assert.match(updated.incidents[0]!.history[0]!.text, /Reopened.*Duplicate/);
  assert.equal(updated.incidents[0]?.severity, "Critical");
  const reopened = triage(done, ids, { status: "New" }, "", 5);
  assert.equal(reopened.incidents[0]?.resolution, null);
  assert.equal(
    triage(reopened, ids, { status: "Resolved" }, "", 6).incidents[0]
      ?.resolution,
    "Unspecified",
  );
});

test("lower-priority context leaves a manual closure and its rating intact", () => {
  const opened = log(restartRules, "restart", 0);
  const done = triage(
    opened,
    [opened.incidents[0]!.id],
    { resolution: "Fixed" },
    "",
    1,
  );
  const updated = log(done, "config", 2);
  assert.equal(updated.incidents[0]?.ruleId, "expected");
  assert.equal(updated.incidents[0]?.resolution, "Fixed");
  assert.equal(updated.incidents[0]?.severity, "Medium");
});
