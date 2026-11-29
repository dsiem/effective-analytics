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
  assert.match(result.failure, /start date must be on or before/);
});
