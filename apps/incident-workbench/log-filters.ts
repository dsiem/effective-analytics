import { searchTerms } from "./search";
import type { Filters } from "./model";
import type { Log } from "./recording";

export const fieldValue = (log: Log, key: string) => {
  switch (key) {
    case "Device":
      return log.device;
    case "Version":
      return log.version;
    case "Pattern":
      return log.pattern;
    case "Level":
      return log.level;
    default:
      return Object.hasOwn(log.fields, key) ? log.fields[key] : undefined;
  }
};

export function logFilters(f: Filters) {
  const include = new URLSearchParams(f.include);
  const exclude = new URLSearchParams(f.exclude);
  if (f.level) include.append("Level", f.level);
  const query = f.logSearch?.trim() ?? "";
  const search = searchTerms(query, ["device", "version", "level", "pattern"]);
  const keys = [...new Set([...include.keys(), ...exclude.keys()])];
  const groups = keys.map((key) => ({
    key,
    yes: new Set(include.getAll(key)),
    no: new Set(exclude.getAll(key)),
  }));
  const active = groups.length > 0 || !!query;
  function matches(log: Log, except?: string) {
    for (const { key, yes, no } of groups) {
      if (key === except) continue;
      const v = fieldValue(log, key);
      if (
        (yes.size && (v === undefined || !yes.has(v))) ||
        (v !== undefined && no.has(v))
      )
        return false;
    }
    if (!query) return true;
    const text = [
      log.pattern,
      log.device,
      log.version,
      log.level,
      log.line,
      ...Object.entries(log.fields).map(([k, v]) => k + "=" + v),
    ].join("\n");
    return search(text, {
      device: log.device,
      version: log.version,
      level: log.level,
      pattern: log.pattern,
    });
  }
  function toggle(key: string, value: string, omit = false) {
    const yes = new URLSearchParams(include),
      no = new URLSearchParams(exclude);
    const target = omit ? no : yes;
    const selected = target.has(key, value);
    yes.delete(key, value);
    no.delete(key, value);
    if (!selected) target.append(key, value);
    return { include: yes.toString(), exclude: no.toString(), level: "" };
  }
  const labels = [
    ...keys.map((key) => {
      const yes = include.getAll(key),
        no = exclude.getAll(key);
      return [
        yes.length ? key + " = " + yes.join(" or ") : "",
        no.length ? key + " ≠ " + no.join(", ") : "",
      ]
        .filter(Boolean)
        .join(" · ");
    }),
    f.logSearch?.trim() && "Search " + f.logSearch.trim(),
  ]
    .filter(Boolean)
    .join(" · ");
  return { active, include, exclude, matches, toggle, labels };
}

export function facetCounts(
  rows: readonly Log[],
  filters: ReturnType<typeof logFilters>,
  key: string,
) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = fieldValue(row, key);
    if (value !== undefined && filters.matches(row, key))
      counts.set(value, (counts.get(value) ?? 0) + row.count);
  }
  return counts;
}
