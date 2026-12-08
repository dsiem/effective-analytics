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
  return incidents.filter(
    (other) =>
      other.id !== incident.id &&
      ((incident.device && other.device === incident.device) ||
        (incident.ruleId && other.ruleId === incident.ruleId)),
  );
}
