import { test } from "node:test";
import assert from "node:assert/strict";
import {
  measureRange,
  select,
  valueRule,
  type CellColumn,
} from "../src/cell-range.js";
import type { TableField } from "../src/table-controls.js";

function column(
  label: string,
  kind: TableField["kind"],
  values: readonly (string | null)[],
  unit?: string,
): CellColumn {
  return {
    id: label,
    label,
    fields: [{ id: label, label, kind, values, ...(unit ? { unit } : {}) }],
    value: (row) => values[row]!,
    text: (row) => values[row] ?? "—",
  };
}
const range = select({ row: 0, col: 0 }, { row: 2, col: 2 });
test("backward ranges copy in display order, preserve TSV boundaries, and summarize each numeric field independently", () => {
  const amount = column("Fare", "number", ["0.1", "0.2", null], "$");
  const distance = column("Distance", "number", ["2", "4", "9"], "mi");
  const note = column("Note", "text", ['A\t"B"', "two\nlines", "00123"]);
  assert.deepEqual(measureRange(range, [amount, distance, note]), {
    count: 9,
    text: '0.1\t2\t"A\t""B"""\n0.2\t4\t"two\nlines"\n\t9\t00123',
    numbers: [
      {
        id: "Fare",
        label: "Fare",
        count: 2,
        sum: "$0.30",
        average: "$0.15",
        min: "$0.10",
        max: "$0.20",
      },
      {
        id: "Distance",
        label: "Distance",
        count: 3,
        sum: "15 mi",
        average: "5 mi",
        min: "2 mi",
        max: "9 mi",
      },
    ],
  });
  assert.equal(measureRange(select({ row: 0, col: 0 }), [note]).text, 'A\t"B"');
});
test("SQL decimal values retain precision and repeating averages indicate rounding", () => {
  const input = column("Amount", "number", [
    "9007199254740993.01",
    "-9007199254740992.01",
    "0",
  ]);
  assert.deepEqual(
    measureRange(select({ row: 0, col: 0 }, { row: 2, col: 0 }), [input])
      .numbers,
    [
      {
        id: "Amount",
        label: "Amount",
        count: 3,
        sum: "1",
        average: "≈ 0.333333",
        min: "-9007199254740992.01",
        max: "9007199254740993.01",
      },
    ],
  );
});
test("cell filters preserve exact text, use calendar days, and handle missing values", () => {
  const text = column("zip", "text", []).fields[0]!;
  const day = column("pickup", "date", []).fields[0]!;
  assert.deepEqual(valueRule(text, "00123", false), {
    field: "zip",
    op: "notIn",
    values: ["00123"],
  });
  assert.deepEqual(valueRule(day, "2016-01-03 12:40:00", true), {
    field: "pickup",
    op: "eq",
    values: ["2016-01-03"],
  });
  assert.deepEqual(valueRule(text, null, true), {
    field: "zip",
    op: "empty",
    values: [],
  });
  assert.deepEqual(valueRule(text, null, false), {
    field: "zip",
    op: "notEmpty",
    values: [],
  });
});
