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
