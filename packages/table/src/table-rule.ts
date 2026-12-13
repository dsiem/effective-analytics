import { isCalendarDay } from "@effective-analytics/ui-controls";
import type { ColumnKind } from "./local-data.js";
import { Schema, Struct } from "effect";
import { compareNumbers } from "./table-distribution.js";

export type TableField = {
  readonly id: string;
  readonly label: string;
  readonly kind: ColumnKind;
  readonly unit?: string;
  readonly nullable?: boolean;
  readonly values: readonly (string | null)[];
};

export function fieldById(
  fields: readonly TableField[],
  id: string,
): TableField {
  const field = fields.find((field) => field.id === id);
  if (!field) throw new RangeError(`Unknown table field: ${id}`);
  return field;
}

const conditions = {
  number: {
    gte: "at least",
    lte: "at most",
    between: "between",
    eq: "equals",
    neq: "does not equal",
    gt: "greater than",
    lt: "less than",
  },
  date: {
    eq: "on",
    between: "between",
    gte: "on or after",
    lte: "on or before",
    gt: "after",
    lt: "before",
    neq: "not on",
  },
  text: {
    in: "is one of",
    notIn: "is none of",
    contains: "contains",
    startsWith: "starts with",
  },
};

const nullable = { empty: "is empty", notEmpty: "is not empty" };
const Operator = Schema.Literals(
  Struct.keys({
    ...conditions.number,
    ...conditions.date,
    ...conditions.text,
    ...nullable,
  }),
);
type Operator = typeof Operator.Type;

export function operators(
  field: TableField,
): Partial<Record<Operator, string>> {
  return { ...conditions[field.kind], ...(field.nullable ? nullable : {}) };
}

const shortLabels = {
  contains: "contains",
  startsWith: "starts with",
  in: "is",
  notIn: "is not",
  gte: "≥",
  lte: "≤",
  eq: "=",
  neq: "≠",
  gt: ">",
  lt: "<",
  empty: "empty",
  notEmpty: "not empty",
  between: null,
} satisfies Record<Operator, string | null>;

export function quickOperators(field: TableField) {
  const allowed = operators(field);
  const labels: Partial<Record<Operator, string>> = {};
  for (const op of Struct.keys(shortLabels)) {
    const label = shortLabels[op];
    if (label !== null && Object.hasOwn(allowed, op)) labels[op] = label;
  }
  return labels;
}

export const Rule = Schema.Struct({
  disabled: Schema.optionalKey(Schema.Literal(true)),
  field: Schema.String,
  op: Operator,
  values: Schema.Array(Schema.String),
});

const defaults = { number: "gte", date: "eq", text: "in" } satisfies Record<
  TableField["kind"],
  Operator
>;
export const multiple = (op: Operator) => op === "in" || op === "notIn";
export const unary = (op: Operator) => op === "empty" || op === "notEmpty";
export function newRule(
  field: TableField,
  op: Operator = defaults[field.kind],
): typeof Rule.Type {
  return {
    field: field.id,
    op,
    values: multiple(op) || unary(op) ? [] : op === "between" ? ["", ""] : [""],
  };
}

export function ruleError(field: TableField, { op, values }: typeof Rule.Type) {
  if (unary(op)) return;
  const [first = "", last = ""] = values;
  if (field.kind === "date" && op === "between" && (!first || !last))
    return "Choose a start and end date.";
  if (!first || (op === "between" && !last) || values.some((v) => !v.trim()))
    return "Choose a value for each input.";
  if (field.kind === "text") return;
  if (
    field.kind === "number" &&
    values.some((v) => !Number.isFinite(Number(v)))
  )
    return "Enter a finite number.";
  if (field.kind === "date" && values.some((v) => !isCalendarDay(v)))
    return "Enter a valid date in YYYY-MM-DD format.";
  if (
    op === "between" &&
    (field.kind === "number" ? compareNumbers(first, last) > 0 : first > last)
  )
    return field.kind === "date"
      ? "The end date must be on or after the start date."
      : "The upper bound must be at least the lower bound.";
  return undefined;
}

export function setRule(
  filters: readonly (typeof Rule.Type)[],
  index: number,
  rule: typeof Rule.Type,
) {
  return index === filters.length
    ? [...filters, rule]
    : filters.with(index, rule);
}
