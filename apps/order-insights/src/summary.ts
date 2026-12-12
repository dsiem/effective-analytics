import { statuses, type Filters, type Row } from "./report.js";

export function summarize(
  rows: readonly Row[],
  statusFilter: Filters["status"],
) {
  const groups = new Map<
    string | null,
    { size: bigint; counts: Map<string, bigint> }
  >();
  const totals = new Map<string, bigint>();
  let total = 0n;
  let max = 1n;
  for (const { priority, status, orders } of rows) {
    const group = groups.get(priority) ?? {
      size: 0n,
      counts: new Map<string, bigint>(),
    };
    const key =
      status !== null && Object.hasOwn(statuses, status) ? status : "other";
    group.counts.set(key, (group.counts.get(key) ?? 0n) + orders);
    totals.set(key, (totals.get(key) ?? 0n) + orders);
    group.size += orders;
    groups.set(priority, group);
    total += orders;
    if (group.size > max) max = group.size;
  }
  const showTotal = statusFilter === "all";
  const columns = Object.entries(statuses).filter(
    ([key]) => showTotal || statusFilter === key,
  );
  if (totals.has("other")) columns.push(["other", "Other"]);

  const priorities = [...groups].sort(([a], [b]) =>
    a === b ? 0 : a === null ? 1 : b === null ? -1 : a.localeCompare(b),
  );
  return { priorities, totals, columns, total, max, showTotal };
}
