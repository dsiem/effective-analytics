import type { Incident, Rule, Workspace } from "./domain";

type Days = 7 | 30;
export const reportingDays = (days: string | undefined): Days =>
  days === "7" ? 7 : 30;
const day = 86_400_000;
export const reportDate = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function periodStart(days: Days, now: number) {
  return (Math.floor(now / day) - days + 1) * day;
}

export function daily(rows: readonly Incident[], start: number, days: Days) {
  const points = Array.from({ length: days }, (_, i) => ({
    label: reportDate.format(start + i * day),
    value: 0,
  }));
  for (const row of rows) {
    const point = points[Math.floor((row.created - start) / day)];
    if (point) point.value++;
  }
  return points;
}

export function ruleTree(rules: readonly Rule[]) {
  const children = Map.groupBy(rules, (rule) => rule.parentId);
  const branch = (id: string | null) => children.get(id) ?? [];
  function walk(
    rule: Rule,
    ancestors: readonly Rule[],
  ): Array<{ rule: Rule; path: readonly Rule[] }> {
    const path = [...ancestors, rule];
    return [
      { rule, path },
      ...branch(rule.id).flatMap((child) => walk(child, path)),
    ];
  }
  const families = branch(null).map((root) => ({
    root,
    members: walk(root, []),
  }));
  return { branch, families };
}

export function reportData(workspace: Workspace, days: Days, now: number) {
  const start = periodStart(days, now);
  const recent = workspace.incidents.filter(
    (row) => row.created >= start && row.created <= now,
  );
  const tree = ruleTree(workspace.rules);
  const paths = new Map(
    tree.families.flatMap((family) =>
      family.members.map(({ rule, path }) => [rule.id, path] as const),
    ),
  );
  // Count each incident once under its matching rule and each ancestor.
  const matches = new Map<string, Incident[]>();
  for (const row of recent) {
    if (!row.ruleId) continue;
    for (const rule of paths.get(row.ruleId) ?? []) {
      const bucket = matches.get(rule.id);
      if (bucket) bucket.push(row);
      else matches.set(rule.id, [row]);
    }
  }
  const hits = (id: string) => matches.get(id) ?? [];
  return { start, recent, tree, hits };
}
