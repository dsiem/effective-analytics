import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema } from "effect";
import { JobRunId, JobRunSummary } from "../src/contracts.js";

test("run IDs must be positive safe integers", () => {
  const valid = Schema.is(JobRunId);
  for (const id of [1, Number.MAX_SAFE_INTEGER]) assert.ok(valid(id));
  for (const id of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "1"]) {
    assert.equal(valid(id), false);
  }
});

test("run summaries accept normalized states and reject provider payloads", () => {
  const valid = Schema.is(JobRunSummary);
  const queued = {
    id: 1,
    state: "queued",
    startedAt: null,
    endedAt: null,
    requestedBy: null,
  };
  assert.ok(valid(queued));
  assert.equal(valid({ ...queued, state: "WAITING_FOR_RETRY" }), false);
  assert.equal(valid({ ...queued, id: 0 }), false);
});
