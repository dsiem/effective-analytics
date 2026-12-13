import { compareNumbers } from "./table-distribution.js";
import { fieldById } from "./table-rule.js";
import type { LocalTableData } from "./local-data.js";
import type { TableField, TableQuery } from "./table-controls.js";

type Query = typeof TableQuery.Type;
type Kind = TableField["kind"];

function instant(value: string) {
  const iso = value.replace(" ", "T").replace(/(\.\d{3})\d+/, "$1");
  return Date.parse(
    iso.length === 10 || /(?:Z|[+-]\d\d:\d\d)$/.test(iso) ? iso : iso + "Z",
  );
}

export function resultFields({
  columns,
  rows,
}: Pick<LocalTableData, "columns" | "rows">): TableField[] {
  const counts = new Map<string, number>();
  for (const { name } of columns) counts.set(name, (counts.get(name) ?? 0) + 1);
  return columns.map(({ name, kind }, index) => {
    const values = rows.map((row) => row[index] || null);
    const label = name || `Column ${index + 1}`;
    return {
      id: String(index),
      label: (counts.get(name) ?? 0) > 1 ? `${label} (${index + 1})` : label,
      kind,
      nullable: values.includes(null),
      values,
    };
  });
}

const alphabetic = new Intl.Collator(undefined, {
  sensitivity: "accent",
});
const subMillis = (value: string) =>
  (value.match(/\.(\d+)/)?.[1] ?? "").padEnd(9, "0").slice(3);
function compare(kind: Kind, a: string, b: string) {
  if (a === b) return 0;
  switch (kind) {
    case "date":
      return (
        instant(a) - instant(b) || Number(subMillis(a)) - Number(subMillis(b))
      );
    case "text":
      return alphabetic.compare(a, b);
    case "number":
      return compareNumbers(a, b);
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
}

function rowFilter(
  { kind, values: cells }: TableField,
  { op, values }: Query["filters"][number],
): (row: number) => boolean {
  const test = (matches: (value: string) => boolean) => (row: number) => {
    const value = cells[row];
    return (
      value != null && matches(kind === "date" ? value.slice(0, 10) : value)
    );
  };
  const [first = "", last = ""] = values;
  switch (op) {
    case "in":
    case "notIn": {
      const choices = new Set(values.map((value) => value.toLowerCase()));
      return test(
        (value) => choices.has(value.toLowerCase()) === (op === "in"),
      );
    }
    case "contains":
    case "startsWith": {
      const needle = first.toLowerCase();
      return test(
        op === "contains"
          ? (value) => value.toLowerCase().includes(needle)
          : (value) => value.toLowerCase().startsWith(needle),
      );
    }
    case "eq":
      return test((value) => compare(kind, value, first) === 0);
    case "neq":
      return test((value) => compare(kind, value, first) !== 0);
    case "gt":
      return test((value) => compare(kind, value, first) > 0);
    case "gte":
      return test((value) => compare(kind, value, first) >= 0);
    case "lt":
      return test((value) => compare(kind, value, first) < 0);
    case "lte":
      return test((value) => compare(kind, value, first) <= 0);
    case "between":
      return test(
        (value) =>
          compare(kind, value, first) >= 0 && compare(kind, value, last) <= 0,
      );
    case "empty":
      return (row) => cells[row] == null;
    case "notEmpty":
      return (row) => cells[row] != null;
  }
}

export function resultOrder(
  fields: readonly TableField[],
  query: Query,
): number[] {
  const rows = Array.from(
    { length: fields[0]?.values.length ?? 0 },
    (_, i) => i,
  );
  const filters = query.filters
    .filter((rule) => !rule.disabled)
    .map((rule) => rowFilter(fieldById(fields, rule.field), rule));
  const filtered = filters.length
    ? rows.filter((row) =>
        query.match === "all"
          ? filters.every((test) => test(row))
          : filters.some((test) => test(row)),
      )
    : rows;
  if (!query.sorts.length) return filtered;
  const sorts = query.sorts.map(({ field, direction }) => ({
    field: fieldById(fields, field),
    direction,
  }));
  return filtered.sort((a, b) => {
    for (const { field, direction } of sorts) {
      const left = field.values[a] ?? null;
      const right = field.values[b] ?? null;
      if (left === right) continue;
      if (left === null) return 1;
      if (right === null) return -1;
      const delta = compare(field.kind, left, right);
      if (delta) return direction === "asc" ? delta : -delta;
    }
    return 0;
  });
}
