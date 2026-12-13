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
  assert.deepEqual(
    start.visible.map(({ id }) => id),
    ["city", "date", "name", "fare"],
  );
  assert.equal(start.move("name", -1), undefined);
  const moved = start.move("date", -1);
  assert.ok(moved);
  assert.deepEqual(
    columnOrder(columns, moved).visible.map(({ id }) => id),
    ["date", "city", "name", "fare"],
  );
  assert.deepEqual(
    columnOrder(columns, { ...moved, pinned: [] }).visible.map(({ id }) => id),
    ["name", "date", "fare", "city"],
  );
});
test("reintroduced fields keep their place, new fields appear, and stale IDs disappear", () => {
  const state = {
    ...defaultColumns,
    order: ["fare", "old", "city", "name"],
    hidden: ["city"],
  };
  assert.deepEqual(
    columnOrder(columns, state).visible.map(({ id }) => id),
    ["fare", "name", "date"],
  );
  assert.deepEqual(
    columnOrder(columns, { ...state, hidden: [] }).visible.map(({ id }) => id),
    ["fare", "city", "name", "date"],
  );
  assert.deepEqual(
    columnOrder([{ id: "city", label: "city" }], state).visible.map(
      ({ id }) => id,
    ),
    ["city"],
  );
});

test("moving an unknown column leaves the layout unchanged", () => {
  const layout = columnOrder(columns, defaultColumns);
  assert.equal(layout.move("removed", 1), undefined);
  assert.equal(layout.move("removed", -1), undefined);
});
