import { compareNumbers } from "./table-distribution.js";
import type { ResultTable } from "@dsiem/workbench-core/contracts";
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
}: Pick<ResultTable, "columns" | "rows">): TableField[] {
  const counts = new Map<string, number>();
  for (const { name } of columns) counts.set(name, (counts.get(name) ?? 0) + 1);
  return columns.map(({ name, kind }, index) => {
    const values = rows.map((row) => row[index] || null);
    const label = name || `Column ${index + 1}`;
    return {
      id: String(index),
      label: counts.get(name)! > 1 ? `${label} (${index + 1})` : label,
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

function matches(
  kind: Kind,
  raw: string | null,
  { op, values }: Query["filters"][number],
) {
  if (op === "empty") return raw === null;
  if (op === "notEmpty") return raw !== null;
  if (raw === null) return false;
  const value = kind === "date" ? raw.slice(0, 10) : raw;
  const first = values[0]!;
  switch (op) {
    case "in":
    case "notIn": {
      const found = values.some(
        (choice) => choice.toLowerCase() === value.toLowerCase(),
      );
      return op === "in" ? found : !found;
    }
    case "contains":
      return value.toLowerCase().includes(first.toLowerCase());
    case "startsWith":
      return value.toLowerCase().startsWith(first.toLowerCase());
    case "eq":
      return compare(kind, value, first) === 0;
    case "neq":
      return compare(kind, value, first) !== 0;
    case "gt":
      return compare(kind, value, first) > 0;
    case "gte":
      return compare(kind, value, first) >= 0;
    case "lt":
      return compare(kind, value, first) < 0;
    case "lte":
      return compare(kind, value, first) <= 0;
    case "between":
      return (
        compare(kind, value, first) >= 0 &&
        compare(kind, value, values[1]!) <= 0
      );
    default: {
      const exhaustive: never = op;
      return exhaustive;
    }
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
  const active = query.filters.filter((rule) => !rule.disabled);
  const filtered = active.length
    ? rows.filter((row) => {
        const test = (rule: Query["filters"][number]) => {
          const field = fields[Number(rule.field)]!;
          return matches(field.kind, field.values[row]!, rule);
        };
        return query.match === "all" ? active.every(test) : active.some(test);
      })
    : rows;
  if (!query.sorts.length) return filtered;
  return filtered.sort((a, b) => {
    for (const sort of query.sorts) {
      const field = fields[Number(sort.field)]!;
      const left = field.values[a]!;
      const right = field.values[b]!;
      if (left === right) continue;
      if (left === null) return 1;
      if (right === null) return -1;
      const delta = compare(field.kind, left, right);
      if (delta) return sort.direction === "asc" ? delta : -delta;
    }
    return 0;
  });
}
