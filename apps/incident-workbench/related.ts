import { icon } from "@dsiem/ui-controls";
import type { H } from "@dsiem/workbench-ui";
import type { Incident } from "./domain";
import { relatedIncidents } from "./inbox-order";
import { incidentLink, type Filters, type Msg } from "./model";
import { date } from "./ui";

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
  placement: "sidebar" | "workspace",
) {
  const related = relatedIncidents(current, incidents);
  if (!related.length) return null;
  const links = related.map(({ incident, matches }) =>
    h.a
      .key(incident.id)
      .class("iw-related-link")
      .attr("href", incidentLink(incident.id, inbox))
      .children(
        h.span.children(
          h.span
            .class("iw-related-title")
            .children(incident.id + " · " + incident.title),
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
        icon(h, "chevron-right"),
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
  return h.details
    .key("related:" + current.id)
    .class(
      placement === "workspace" ? "iw-related-menu" : "iw-details-disclosure",
    )
    .children(h.summary.children("Related incidents"), list);
}
