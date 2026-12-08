import { BigDecimal, Option, Schema } from "effect";
import type { TableField, TableQuery } from "./table-controls.js";
import { formatValue } from "./table-distribution.js";

const Point = Schema.Struct({ row: Schema.Natural, col: Schema.Natural });
export type Point = typeof Point.Type;
export const CellSelection = Schema.NullOr(
  Schema.Struct({
    anchor: Point,
    end: Point,
    extend: Schema.Boolean,
    menu: Schema.NullOr(
      Schema.Union([
        Schema.Struct({
          ...Point.fields,
          source: Schema.Literal("cell"),
          x: Schema.Number,
          y: Schema.Number,
        }),
        Schema.Struct({
          ...Point.fields,
          source: Schema.Literals(["menu", "details"]),
        }),
      ]),
    ),
  }),
);
export type Selection = NonNullable<typeof CellSelection.Type>;
export type Rule = (typeof TableQuery.Type.filters)[number];
export type CellColumn = {
  readonly id: string;
  readonly label: string;
  readonly fields: readonly TableField[];
  readonly value: (row: number, field: string) => string | null;
  readonly text: (row: number) => string;
};

export function select(end: Point, anchor = end): Selection {
  return { anchor, end, menu: null, extend: false };
}
export function bounds({ anchor, end }: Selection) {
  return {
    top: Math.min(anchor.row, end.row),
    bottom: Math.max(anchor.row, end.row),
    left: Math.min(anchor.col, end.col),
    right: Math.max(anchor.col, end.col),
  };
}
export function contains(
  range: ReturnType<typeof bounds>,
  { row, col }: Point,
) {
  return (
    row >= range.top &&
    row <= range.bottom &&
    col >= range.left &&
    col <= range.right
  );
}
export function valueRule(
  field: TableField,
  value: string | null,
  include: boolean,
): Rule {
  if (value === null)
    return { field: field.id, op: include ? "empty" : "notEmpty", values: [] };
  const op =
    field.kind === "text" ? (include ? "in" : "notIn") : include ? "eq" : "neq";
  return {
    field: field.id,
    op,
    values: [field.kind === "date" ? value.slice(0, 10) : value],
  };
}
export function copyValue(column: CellColumn, row: number) {
  return column.fields.length === 1
    ? (column.value(row, column.fields[0]!.id) ?? "")
    : column.text(row);
}
const quote = (v: string) =>
  /["\t\r\n]/.test(v) ? '"' + v.replaceAll('"', '""') + '"' : v;

type Stats = {
  count: number;
  sum: BigDecimal.BigDecimal;
  min: BigDecimal.BigDecimal;
  max: BigDecimal.BigDecimal;
};
function accumulate(stats: Stats | undefined, value: string | null) {
  if (value === null) return stats;
  const parsed = BigDecimal.fromString(value);
  if (Option.isNone(parsed)) return stats;
  const n = parsed.value;
  return stats
    ? {
        count: stats.count + 1,
        sum: BigDecimal.sum(stats.sum, n),
        min: BigDecimal.min(stats.min, n),
        max: BigDecimal.max(stats.max, n),
      }
    : { count: 1, sum: n, min: n, max: n };
}
function summarize(field: TableField, s: Stats) {
  const format = (n: BigDecimal.BigDecimal) => {
    const value = BigDecimal.format(n);
    if (field.unit !== "$" || /e/i.test(value))
      return formatValue(field, value);
    const [whole, fraction = ""] = value.split(".");
    return (
      "$" +
      whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",") +
      "." +
      fraction.padEnd(2, "0")
    );
  };
  const mean = BigDecimal.divideUnsafe(
    s.sum,
    BigDecimal.fromNumberUnsafe(s.count),
  );
  const rounded = BigDecimal.round(mean, {
    scale: Math.max(6, mean.scale - String(mean.value).length + 6),
  });
  return {
    id: field.id,
    label: field.label,
    count: s.count,
    sum: format(s.sum),
    average: (BigDecimal.equals(mean, rounded) ? "" : "≈ ") + format(rounded),
    min: format(s.min),
    max: format(s.max),
  };
}

// Read logical rows, including unmounted ones. Use the source value for single
// fields so copied numbers retain their precision and blank cells stay blank.
export function measureRange(
  selection: Selection,
  columns: readonly CellColumn[],
) {
  const { top, bottom, left, right } = bounds(selection);
  const selected = columns.slice(left, right + 1);
  const stats = new Map<TableField, Stats>();
  const lines: string[] = [];
  for (let row = top; row <= bottom; row++) {
    const values = selected.map((column) => {
      const raw = copyValue(column, row);
      const field = column.fields[0];
      if (field?.kind === "number" && column.fields.length === 1) {
        const next = accumulate(stats.get(field), raw || null);
        if (next) stats.set(field, next);
      }
      return quote(raw);
    });
    lines.push(values.join("\t"));
  }
  const count = (bottom - top + 1) * (right - left + 1);
  return {
    count,
    text: count === 1 ? copyValue(selected[0]!, top) : lines.join("\n"),
    numbers: [...stats].map(([f, s]) => summarize(f, s)),
  };
}
const cache = new WeakMap<
  object,
  { key: string; value: ReturnType<typeof measureRange> }
>();
export function currentRange(
  dataset: object,
  selection: Selection,
  columns: readonly CellColumn[],
) {
  const key = JSON.stringify([bounds(selection), columns.map((c) => c.id)]);
  const saved = cache.get(dataset);
  if (saved?.key === key) return saved.value;
  const value = measureRange(selection, columns);
  cache.set(dataset, { key, value });
  return value;
}
