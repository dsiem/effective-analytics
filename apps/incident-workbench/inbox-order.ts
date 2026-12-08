import { severities, type Incident } from "./domain";

export function compareIncidents(a: Incident, b: Incident, sort?: string) {
  if (sort === "newest") return b.created - a.created;
  if (sort === "oldest") return a.created - b.created;
  const severity =
    severities.indexOf(a.severity) - severities.indexOf(b.severity);
  if (sort === "severity") return severity || b.created - a.created;
  return (
    severity ||
    Number(Boolean(a.owner)) - Number(Boolean(b.owner)) ||
    Number(a.status !== "New") - Number(b.status !== "New") ||
    b.created - a.created
  );
}

export function relatedIncidents(
  incident: Incident,
  incidents: readonly Incident[],
) {
  return incidents
    .flatMap((other) => {
      if (other.id === incident.id) return [];
      const gap = Math.abs(other.created - incident.created);
      const nearby = gap <= 60 * 60_000;
      const matches: string[] = [];
      if (incident.device && other.device === incident.device)
        matches.push("Same device");
      if (incident.ruleId && other.ruleId === incident.ruleId)
        matches.push("Same rule");
      if (
        incident.version &&
        other.version === incident.version &&
        (nearby || matches.length)
      )
        matches.push("Same version " + incident.version);
      return matches.length ? [{ incident: other, matches, gap, nearby }] : [];
    })
    .sort(
      (a, b) =>
        Number(b.nearby) - Number(a.nearby) ||
        b.matches.length - a.matches.length ||
        a.gap - b.gap ||
        a.incident.id.localeCompare(b.incident.id),
    )
    .slice(0, 5);
}
