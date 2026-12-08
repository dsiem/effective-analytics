import { lineage, compareClassification, type Rule } from "./domain";
import type { RuleResult, RuleRun } from "./rule-results";

export function classifications(
  rules: readonly Rule[],
  results: readonly RuleRun[],
) {
  const matches = new Map(
    results.map((result) => [result.id, new Set(result.matches)]),
  );
  if (
    rules.some(
      (rule) =>
        !matches.has(rule.id) ||
        results.find((result) => result.id === rule.id)?.error,
    )
  )
    return null;
  const paths = rules.map((rule) => ({ rule, path: lineage(rules, rule.id) }));
  const outcomes = new Map<number, Rule>();
  const observations = new Set(results.flatMap((result) => result.matches));
  for (const id of observations) {
    const matching = paths.filter(({ path }) =>
      path.every((parent) => matches.get(parent.id)?.has(id)),
    );
    const parents = new Set(matching.map(({ rule }) => rule.parentId));
    const winner = matching
      .filter(({ rule }) => !parents.has(rule.id))
      .sort((a, b) =>
        compareClassification(a.rule, a.path.length, b.rule, b.path.length),
      )[0];
    if (winner) outcomes.set(id, winner.rule);
  }
  return outcomes;
}

export function classificationImpact(
  before: readonly Rule[],
  after: readonly Rule[],
  results: readonly RuleResult[],
) {
  const previous = classifications(
    before,
    results.flatMap((result) => (result.previous ? [result.previous] : [])),
  );
  const latest = classifications(after, results);
  if (!previous || !latest) return null;
  const ids = [...new Set([...previous.keys(), ...latest.keys()])].sort(
    (a, b) => a - b,
  );
  const changes = ids
    .map((id) => ({
      id,
      before: previous.get(id) ?? null,
      after: latest.get(id) ?? null,
    }))
    .filter(
      ({ before, after }) =>
        before?.id !== after?.id ||
        before?.severity !== after?.severity ||
        before?.autoResolve !== after?.autoResolve,
    );

  return { previous, latest, changes };
}

type ClassificationChange = {
  id: number;
  before: Rule | null;
  after: Rule | null;
};

export function impactGroups(changes: readonly ClassificationChange[]) {
  const groups: [string, number[]][] = [];
  function include(
    label: string,
    matches: (row: ClassificationChange) => boolean,
  ) {
    const ids = changes.filter(matches).map((row) => row.id);
    if (ids.length) groups.push([label, ids]);
  }
  include("New openings", (row) => !row.before);
  include("Removed openings", (row) => !row.after);
  include(
    "Newly critical",
    (row) =>
      row.before?.severity !== "Critical" && row.after?.severity === "Critical",
  );
  include(
    "No longer critical",
    (row) =>
      row.before?.severity === "Critical" && row.after?.severity !== "Critical",
  );
  include(
    "New automatic resolutions",
    (row) => !row.before?.autoResolve && !!row.after?.autoResolve,
  );
  include(
    "From automatic resolution to triage",
    (row) => !!row.before?.autoResolve && !!row.after && !row.after.autoResolve,
  );
  return groups;
}
