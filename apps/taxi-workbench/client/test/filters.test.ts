import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import { validateDraft } from "../src/features/filters/update";

test("a reversed date range explains how to correct the draft", () => {
  const result = validateDraft(
    { from: "2016-02-20", to: "2016-01-10", zip: "" },
    null,
  );
  assert.ok(Result.isFailure(result));
  assert.match(result.failure.summary, /start date must be on or before/);
  assert.equal(result.failure.to, result.failure.from);
  assert.match(result.failure.to!, /start date must be on or before/);
});

test("unusable dataset metadata still lets the user apply a typed date", () => {
  const result = validateDraft(
    { from: "2016-01-15", to: "", zip: "" },
    { from: "unavailable", to: "2016-02-25", trips: 0 },
  );
  assert.deepEqual(result, Result.succeed({ from: "2016-01-15" }));
});
