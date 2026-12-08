import { reportingDays } from "./reporting";
import { checkRevision } from "./snapshot";
import { versions, type Rule, type Workspace } from "./domain";
import type { Model } from "./model";

export function ruleLocation(m: Pick<Model, "path" | "filters">) {
  const id = m.path.startsWith("rule/") ? m.path.slice(5) : "";
  const parent = m.filters.parent;
  return {
    id,
    parent,
    key: id ? "edit/" + id : "new/" + (parent ?? ""),
    editing: (!!id || m.path === "rules") && m.filters.view === "edit",
  };
}

export function familyNumber(w: Workspace, id: string) {
  return versions(w, id).at(-1)?.number ?? 0;
}

export function withCandidate(w: Workspace, rule: Rule | undefined): Workspace {
  if (!rule) return w;
  return { ...w, rules: [rule, ...w.rules.filter((r) => r.id !== rule.id)] };
}

export function currentRun(m: Model) {
  return m.referenceRun?.revision === checkRevision(m.snapshot)
    ? m.referenceRun
    : null;
}

export const ruleSections = {
  definition: "Definition",
  review: "Review",
  pipeline: "Pipeline",
  incidents: "Incidents",
  discussion: "Discussion",
};
export type RuleSection = keyof typeof ruleSections;

export function ruleListFilters({
  days,
  q,
  scope,
}: Model["filters"]): Model["filters"] {
  return {
    days: String(reportingDays(days)),
    ...(q && { q }),
    ...(scope && { scope }),
  };
}

export function ruleLink(
  filters: Model["filters"],
  target?:
    | { id: string; view?: RuleSection | "edit"; parent?: never }
    | { view: "edit"; parent?: string; id?: never },
) {
  const query = new URLSearchParams(ruleListFilters(filters));
  if (target?.view) query.set("view", target.view);
  if (target?.parent) query.set("parent", target.parent);
  return (
    (target?.id ? "#rule/" + encodeURIComponent(target.id) : "#rules") +
    "?" +
    query
  );
}
