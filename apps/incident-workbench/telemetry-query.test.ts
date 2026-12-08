import assert from "node:assert/strict";
import { test } from "node:test";
import { ManagedRuntime } from "effect";
import { prepareInvestigation, TelemetryLive } from "./telemetry-query";

import type { TelemetryRequest } from "./worker-protocol";
const start = Date.UTC(2026, 0, 1);
const end = start + 60_000;
const request: TelemetryRequest = {
  id: 1,
  revision: 17,
  scope: { start, end, device: "", version: "", signal: "", search: "" },
  events: [
    {
      at: start - 1,
      observation: {
        device: "a",
        version: "1",
        signal: { kind: "log", line: "old" },
      },
      incidentIds: [],
    },
    {
      at: start,
      observation: {
        device: "a",
        version: "1",
        signal: { kind: "log", line: "Retry 50%_\\done" },
      },
      incidentIds: ["INC-1", "INC-2"],
    },
    {
      at: end,
      observation: {
        device: "b",
        version: "1",
        signal: { kind: "log", line: "Retry 5000done" },
      },
      incidentIds: [],
    },
    {
      at: end,
      observation: {
        device: "a",
        version: "2",
        signal: { kind: "metric", metric: "CPU", value: 93, previous: 83 },
      },
      incidentIds: [],
    },
    {
      at: end + 1,
      observation: {
        device: "b",
        version: "2",
        signal: { kind: "log", line: "new" },
      },
      incidentIds: [],
    },
  ],
};
test("investigations execute reusable checked reports against isolated workspace snapshots", async (t) => {
  const runtime = ManagedRuntime.make(TelemetryLive);
  t.after(() => runtime.dispose());
  const run = await runtime.runPromise(prepareInvestigation);
  const query = (filters: Partial<TelemetryRequest["scope"]>) =>
    runtime.runPromise(
      run({ ...request, scope: { ...request.scope, ...filters } }),
    );

  const result = await query({});
  assert.deepEqual(result.indices, [3, 2, 1]);
  assert.deepEqual(result.devices, [
    { name: "a", count: 2 },
    { name: "b", count: 1 },
  ]);
  assert.deepEqual(result.versions, [
    { name: "1", count: 2 },
    { name: "2", count: 1 },
  ]);
  assert.equal(result.plans.length, 3);
  assert.match(result.plans[1]!.sql, /GROUP BY/i);
  assert.match(result.plans[1]!.details, /read-only/);
  assert.match(result.plans[1]!.details, /public\.deployments/);
  assert.match(result.plans[1]!.details, /public\.events/);

  const literal = await query({ search: "RETRY 50%_\\dONE" });
  assert.deepEqual(literal.indices, [1]);
  assert.doesNotMatch(literal.plans[0]!.sql, /retry/i);
  assert.deepEqual((await query({ signal: "CPU", search: "pu" })).indices, [3]);
  assert.deepEqual(
    (await query({ device: "a", version: "1", signal: "Log" })).indices,
    [1],
  );
  assert.deepEqual((await query({ search: "' OR TRUE --" })).indices, []);

  await assert.rejects(query({ search: "invalid\0text" }));
  const [empty, full] = await Promise.all([
    runtime.runPromise(run({ ...request, revision: 18, events: [] })),
    query({}),
  ]);
  assert.deepEqual(empty.indices, []);
  assert.deepEqual(empty.devices, []);
  assert.deepEqual(full, result);
});
