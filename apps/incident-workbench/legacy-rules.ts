import {
  contextMinutes,
  describe,
  type Condition,
  type LegacyRule,
  type Rule,
} from "./domain.ts";

// Only bootstrap old condition-only rules. Subsequent edits must leave the
// reference independent of the pipeline, including changes to its ancestors.
function predicate(c: Condition, row: string) {
  if (c.kind === "log")
    return `strpos(lower(${row}.line), lower('${c.pattern.replaceAll("'", "''")}')) > 0`;
  const metric = `${row}.metric = '${c.metric}'`;
  const value = row + ".value";
  if (c.kind === "above" || c.kind === "below")
    return `${metric} AND ${value} ${c.kind === "above" ? ">" : "<"} ${c.value}`;
  const previous = row + ".previous";
  const delta =
    c.kind === "increase" ? `${value} - ${previous}` : `${previous} - ${value}`;
  const ratio = `(${delta}) / NULLIF(${previous}, 0)`;
  return `${metric}
    AND ${previous} > 0 AND ${delta} > 0
    AND ${ratio} + 2.220446049250313e-16 * greatest(1, ${ratio}) >= ${c.value}::float8 / 100`;
}

export function upgradeRules(
  rules: readonly (typeof LegacyRule.Type)[],
): Rule[] {
  return rules.map((rule) => {
    const path = [rule];
    while (path[0]!.parentId !== null) {
      const parent = rules.find((r) => r.id === path[0]!.parentId);
      if (!parent || path.includes(parent))
        throw Error("Invalid parent for " + rule.name);
      path.unshift(parent);
    }
    const root = path[0]!;
    const context = path.slice(1);
    const window = contextMinutes * 60_000;
    const referenceSql = [
      "SELECT r.id FROM observations r",
      "WHERE " + predicate(root.condition, "r"),
      ...context.map(
        ({ condition }) => `  AND EXISTS (
    SELECT 1 FROM observations s
    WHERE s.device = r.device
      AND abs(s.at_ms - r.at_ms) <= ${window}
      AND ${predicate(condition, "s")}
  )`,
      ),
    ].join("\n");
    const detail = (c: Condition) =>
      describe(c) +
      (c.kind === "log"
        ? " (case insensitive)"
        : c.kind === "increase" || c.kind === "decrease"
          ? " relative to the supplied previous reading, which must be nonzero"
          : "");
    const description = [
      detail(root.condition) + ".",
      ...context.map(
        ({ condition }) =>
          `On the same device, within ${contextMinutes} minutes before or after that event, also require ${detail(condition)}.`,
      ),
    ].join(" ");
    return { ...rule, description, referenceSql };
  });
}
