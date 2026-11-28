import assert from "node:assert/strict";
import { test } from "node:test";
import { Message as FilterMessage } from "../src/features/filters/messages";
import * as Filters from "../src/features/filters/model";
import { updateFilters } from "../src/features/filters/update";

test("invalid draft filters report an error without requesting navigation", () => {
  const result = updateFilters(
    {
      ...Filters.init(),
      filterDraft: { from: "2016-02-20", to: "2016-01-10", zip: "" },
      error: "",
    },
    FilterMessage.ApplyFilters(),
    { filters: { zip: "10001" }, metadata: null },
  );
  assert.equal(result.outMessage, undefined);
  assert.match(result.model.error, /start date must be on or before/);
});
