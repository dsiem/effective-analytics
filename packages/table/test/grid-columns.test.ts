import { test } from "node:test";
import assert from "node:assert/strict";
import { columnOrder, defaultColumns } from "../src/grid-columns.js";

const columns = ["name", "city", "fare", "date"].map((id) => ({
  id,
  label: id,
}));
test("pinning groups columns without destroying their manual order", () => {
  const start = columnOrder(columns, {
    ...defaultColumns,
    pinned: ["city", "date"],
  });
  assert.deepEqual(start.ids, ["city", "date", "name", "fare"]);
  assert.equal(start.move("name", -1), undefined);
  const moved = start.move("date", -1);
  assert.ok(moved);
  assert.deepEqual(columnOrder(columns, moved).ids, [
    "date",
    "city",
    "name",
    "fare",
  ]);
  assert.deepEqual(columnOrder(columns, { ...moved, pinned: [] }).ids, [
    "name",
    "date",
    "fare",
    "city",
  ]);
});
test("reintroduced fields keep their place, new fields appear, and stale IDs disappear", () => {
  const state = {
    ...defaultColumns,
    order: ["fare", "old", "city", "name"],
    hidden: ["city"],
  };
  assert.deepEqual(columnOrder(columns, state).ids, ["fare", "name", "date"]);
  assert.deepEqual(columnOrder(columns, { ...state, hidden: [] }).ids, [
    "fare",
    "city",
    "name",
    "date",
  ]);
  assert.deepEqual(columnOrder([{ id: "city", label: "city" }], state).ids, [
    "city",
  ]);
});
