import assert from "node:assert/strict";
import { test } from "node:test";
import { resultFields, resultOrder } from "../src/local-rows.js";

test("paused rules are absent from both match modes and retain the sort order", () => {
  const fields = resultFields(["fare"], [["1"], ["2"], ["3"]]);
  const middle = { field: "0", op: "eq", values: ["2"] } as const;
  const paused = {
    field: "0",
    op: "eq",
    values: ["3"],
    disabled: true,
  } as const;
  const sorts = [{ field: "0", direction: "desc" }] as const;
  for (const match of ["all", "any"] as const) {
    assert.deepEqual(
      resultOrder(fields, { match, filters: [middle, paused], sorts }),
      [1],
    );
    assert.deepEqual(
      resultOrder(fields, { match, filters: [paused], sorts }),
      [2, 1, 0],
    );
  }
});

test("type inference preserves identifiers, ambiguous text, and duplicate columns", () => {
  const fields = resultFields(
    ["pickup_zip", "area", "day", "day", "cost", "mixed", "missing"],
    [
      ["10001", "007", "2024-02-29", "2023-02-29", "-2.25", "3"],
      ["10002", "123", "2024-03-01", "2023-03-01", "1e2", "n/a", ""],
    ],
  );
  assert.deepEqual(
    fields.map(({ kind }) => kind),
    ["text", "text", "date", "text", "number", "text", "text"],
  );
  assert.equal(fields[6]?.nullable, true);
  assert.notEqual(fields[2]?.label, fields[3]?.label);
  assert.deepEqual(
    resultOrder(fields, {
      match: "all",
      filters: [{ field: "6", op: "empty", values: [] }],
      sorts: [],
    }),
    [0, 1],
  );
});

test("secondary numeric ordering preserves decimal precision, stable ties and empty rows last", () => {
  const fields = resultFields(
    ["region", "revenue"],
    [
      ["East", "2"],
      ["East", "9007199254740992"],
      ["East", "9007199254740993"],
      ["West", "100"],
      ["East", null],
      ["East", "2.0"],
    ],
  );
  assert.deepEqual(
    resultOrder(fields, {
      match: "all",
      filters: [],
      sorts: [
        { field: "0", direction: "asc" },
        { field: "1", direction: "desc" },
      ],
    }),
    [2, 1, 0, 5, 4, 3],
  );
  assert.deepEqual(
    resultOrder(fields, {
      match: "all",
      filters: [
        { field: "0", op: "in", values: ["EAST"] },
        { field: "1", op: "between", values: ["2", "9007199254740992"] },
      ],
      sorts: [],
    }),
    [0, 1, 5],
  );
});

test("date filters match the day shown, while sorting uses instants including sub-millisecond differences", () => {
  const fields = resultFields(
    ["pickup", "route"],
    [
      ["2024-01-01 12:00:00.000002", "A2"],
      ["2024-01-01T12:00:00.000001Z", "A1"],
      ["2023-12-31T23:59:00-06:00", "B"],
      [null, "C"],
      ["2024-01-01T00:00:30+02:00", "A3"],
    ],
  );
  assert.deepEqual(
    resultOrder(fields, {
      match: "any",
      filters: [
        { field: "0", op: "eq", values: ["2024-01-01"] },
        { field: "1", op: "startsWith", values: ["b"] },
      ],
      sorts: [{ field: "0", direction: "asc" }],
    }),
    [4, 2, 1, 0],
  );
  assert.deepEqual(
    resultOrder(fields, {
      match: "all",
      filters: [{ field: "0", op: "notEmpty", values: [] }],
      sorts: [],
    }),
    [0, 1, 2, 4],
  );
});
