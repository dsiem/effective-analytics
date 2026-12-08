import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import {
  newObservation,
  newRule,
  prepareObservation,
  prepareRule,
} from "./editor-drafts";
import { seed } from "./seed";

test("a rule named from its description gets a distinct ID and keeps the full description", () => {
  const workspace = seed(0);
  const draft = {
    ...newRule(),
    description: "  CPU!\r\nCheck sustained pressure.  ",
  };
  const { rule } = Result.getOrThrow(prepareRule(draft, workspace).change);
  assert.equal(rule.name, "CPU!");
  assert.equal(rule.id, "cpu-2");
  assert.equal(rule.description, "CPU!\r\nCheck sustained pressure.");
});

test("clearing reference SQL also removes the demo condition from the proposed rule", () => {
  const workspace = seed(0);
  const cpu = workspace.rules.find((rule) => rule.id === "cpu");
  assert.ok(cpu?.condition);
  const draft = { ...newRule(cpu), referenceSql: "  " };
  const { rule } = Result.getOrThrow(prepareRule(draft, workspace).change);
  assert.equal(rule.id, cpu.id);
  assert.equal(rule.referenceSql, null);
  assert.equal(rule.condition, null);
});

test("submission validation follows the selected signal and ignores hidden fields", () => {
  const draft = {
    ...newObservation(),
    device: "  edge  ",
    previous: "0",
    value: "101",
    log: "restart",
  };
  assert.ok(Result.isFailure(prepareObservation(draft)));
  const latency = Result.getOrThrow(
    prepareObservation({ ...draft, signal: "Latency" }),
  );
  assert.deepEqual(latency.signal, {
    kind: "metric",
    metric: "Latency",
    previous: 0,
    value: 101,
  });
  const log = Result.getOrThrow(
    prepareObservation({ ...draft, signal: "Log", value: "" }),
  );
  assert.equal(log.device, "edge");
  assert.deepEqual(log.signal, { kind: "log", line: "restart" });
});
