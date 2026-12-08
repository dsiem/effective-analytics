import { conclusionText } from "./conclusion";
import type { Incident, Pin } from "./domain";
import { stamp } from "./study";

export function evidenceText(pins: readonly Pin[]) {
  return pins
    .map((p) =>
      [
        p.title,
        p.body,
        p.note.trim(),
        p.scope,
        "Saved " + stamp(p.at) + " UTC · Source revision " + p.revision,
        "#telemetry?" +
          new URLSearchParams({ ...p.filters, pin: String(p.id) }),
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
}

export function investigationSummary(incident: Incident, pins: readonly Pin[]) {
  const conclusion =
    incident.conclusion && conclusionText(incident.conclusion.value);
  const evidence = evidenceText(pins);
  return [
    "Investigation summary · " + incident.id + " · " + incident.title,
    incident.description,
    conclusion && "Investigation conclusion\n" + conclusion,
    evidence && "Supporting evidence\n" + evidence,
  ]
    .filter(Boolean)
    .join("\n\n");
}
