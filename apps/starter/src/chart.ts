import type { Row } from "./report.js";

const dimension = "Collection";

export const chart = {
  title: "Rows by " + dimension,
  group: (row: Row) => row[dimension],
  measure: (rows: readonly Row[]) => rows.length,
};

// One typed dimension per chart. Reserve ~ for null, empty and escaped text.
export function groupKey(value: string | number | boolean | bigint | null) {
  if (value === null) return "~null";
  const text = String(value);
  return text === "" ? "~empty" : text.startsWith("~") ? "~" + text : text;
}

export function bars(rows: readonly Row[]) {
  return Array.from(Map.groupBy(rows, chart.group), ([label, matches]) => ({
    key: groupKey(label),
    label: label === null ? "(null)" : String(label) || "(empty)",
    rows: matches,
    value: chart.measure(matches),
  })).sort((a, b) => b.value - a.value);
}
