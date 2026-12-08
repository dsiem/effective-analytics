import type { H } from "@dsiem/workbench-ui";
import type { Incident } from "./domain";
import { relatedIncidents } from "./inbox-order";
import { incidentLink, type Filters, type Msg } from "./model";
import { date } from "./ui";
import "./related.css";

function relativeOpening(delta: number) {
  const minutes = Math.floor(Math.abs(delta) / 60_000);
  if (!delta) return "Opened at the same time";
  const duration =
    minutes < 1
      ? "<1 min"
      : minutes < 60
        ? minutes + " min"
        : minutes < 1440
          ? Math.floor(minutes / 60) + " h"
          : Math.floor(minutes / 1440) + " d";
  return duration + (delta < 0 ? " earlier" : " later");
}

export function relatedLinks(
  h: H<Msg>,
  current: Incident,
  incidents: readonly Incident[],
  inbox: Filters | undefined,
  placement: "preview" | "workspace",
) {
  const related = relatedIncidents(current, incidents);
  if (!related.length) return null;
  const links = related.map(({ incident, matches }) =>
    h.a
      .key(incident.id)
      .class("iw-related-link")
      .attr("href", incidentLink(incident.id, inbox))
      .children(
        incident.id + " · " + incident.title,
        h.small.children(
          [incident.device, incident.status].filter(Boolean).join(" · "),
        ),
        h.small.children(
          matches.join(" · "),
          " · ",
          h.time
            .attr("title", date(incident.created))
            .children(relativeOpening(incident.created - current.created)),
        ),
      ),
  );
  const list = h.div
    .class("iw-related-list")
    .children(
      h.small.children(
        "Up to five incidents with the same device or rule, or the same version within an hour of opening. Nearby incidents appear first.",
      ),
      links,
    );
  return placement === "workspace"
    ? h.details
        .key(current.id)
        .class("iw-related-menu")
        .children(h.summary.children("Related incidents"), list)
    : h.section
        .class("iw-related")
        .children(h.h3.children("Related incidents"), list);
}
