import assert from "node:assert/strict";
import { test } from "node:test";
import { ruleError } from "../src/table-rule.js";
import { resultFields, resultOrder } from "../src/local-rows.js";

test("paused rules are absent from both match modes and retain the sort order", () => {
  const fields = resultFields({
    columns: [{ name: "fare", kind: "number" }],
    rows: [["1"], ["2"], ["3"]],
  });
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

test("duplicate names stay distinct and empty cells can be filtered", () => {
  const fields = resultFields({
    columns: [
      { name: "day", kind: "date" },
      { name: "day", kind: "text" },
    ],
    rows: [
      ["2024-02-29", ""],
      ["2024-03-01", "other"],
    ],
  });
  assert.equal(fields[1]?.nullable, true);
  assert.notEqual(fields[0]?.label, fields[1]?.label);
  assert.deepEqual(
    resultOrder(fields, {
      match: "all",
      filters: [{ field: "1", op: "empty", values: [] }],
      sorts: [],
    }),
    [0],
  );
});

test("secondary numeric ordering preserves decimal precision, stable ties and empty rows last", () => {
  const fields = resultFields({
    columns: [
      { name: "region", kind: "text" },
      { name: "revenue", kind: "number" },
    ],
    rows: [
      ["East", "2"],
      ["East", "9007199254740992"],
      ["East", "9007199254740993"],
      ["West", "100"],
      ["East", null],
      ["East", "2.0"],
    ],
  });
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
  const fields = resultFields({
    columns: [
      { name: "pickup", kind: "date" },
      { name: "route", kind: "text" },
    ],
    rows: [
      ["2024-01-01 12:00:00.000002", "A2"],
      ["2024-01-01T12:00:00.000001Z", "A1"],
      ["2023-12-31T23:59:00-06:00", "B"],
      [null, "C"],
      ["2024-01-01T00:00:30+02:00", "A3"],
    ],
  });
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

test("text and number columns compare the same displayed values differently", () => {
  const fields = resultFields({
    columns: [
      { name: "id", kind: "text" },
      { name: "id", kind: "number" },
    ],
    rows: [
      ["2", "2"],
      ["2.0", "2.0"],
      ["10", "10"],
    ],
  });
  const sorted = (field: string) =>
    resultOrder(fields, {
      match: "all",
      filters: [],
      sorts: [{ field, direction: "asc" }],
    });
  assert.deepEqual(sorted("0"), [2, 0, 1]);
  assert.deepEqual(sorted("1"), [0, 1, 2]);
  const filtered = (field: string, op: "in" | "eq") =>
    resultOrder(fields, {
      match: "all",
      filters: [{ field, op, values: ["2"] }],
      sorts: [],
    });
  assert.deepEqual(filtered("0", "in"), [0]);
  assert.deepEqual(filtered("1", "eq"), [0, 1]);
});

test("text filters ignore case and exclude missing cells even for negated choices", () => {
  const fields = resultFields({
    columns: [{ name: "name", kind: "text" }],
    rows: [["North"], ["NORTH"], ["South"], ["West"], [null], [""]],
  });
  const filter = (
    op: "in" | "notIn" | "contains" | "startsWith",
    ...values: string[]
  ) =>
    resultOrder(fields, {
      match: "all",
      filters: [{ field: "0", op, values }],
      sorts: [],
    });
  assert.deepEqual(filter("in", "north", "WEST", "North"), [0, 1, 3]);
  assert.deepEqual(filter("notIn", "north", "WEST"), [2]);
  assert.deepEqual(filter("contains", "TH"), [0, 1, 2]);
  assert.deepEqual(filter("startsWith", "nO"), [0, 1]);
});

test("range filters require two bounds and compare exact decimal values", () => {
  const field = {
    id: "fare",
    label: "Fare",
    kind: "number",
    values: [],
  } as const;
  const error = (...values: string[]) =>
    ruleError(field, { field: field.id, op: "between", values });
  assert.equal(error("1"), "Choose a value for each input.");
  assert.equal(
    error("9007199254740993", "9007199254740992"),
    "The upper bound must be at least the lower bound.",
  );
  assert.equal(error("1", "1.0"), undefined);
});
