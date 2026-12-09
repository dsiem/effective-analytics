import { Dialog } from "effect/ui/kit";
import { icon } from "@dsiem/ui-controls";
import type { H } from "@dsiem/workbench-ui";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { conclusionPanel } from "./conclusion-panel";
import { conclusionText } from "./conclusion";
import type { Incident } from "./domain";
import { incidentMetricReading } from "./incident-brief";
import { relatedIncidents } from "./inbox-order";
import { incidentLink, M, type Filters, type Model, type Msg } from "./model";
import { relatedList } from "./related";
import { date, navCount, severityBadge } from "./ui";
import "./investigation-context.css";

export function investigationContext(h: H<Msg>, m: Model, ticket: Incident) {
  const panel = m.contextPanel;
  const matches = relatedIncidents(ticket, m.snapshot.workspace.incidents);
  const related = panel?.kind === "related";
  const match = related
    ? matches.find(({ incident }) => panel.preview === incident.id)
    : undefined;
  const inbox =
    m.filters.inbox === undefined
      ? undefined
      : Object.fromEntries(new URLSearchParams(m.filters.inbox));
  const saved = ticket.conclusion && conclusionText(ticket.conclusion.value);
  const draft = m.conclusionDrafts[ticket.id];
  const status = draft ? "Draft" : saved ? "Saved" : "";
  const relatedId = "investigation-related";
  const conclusionId = "investigation-conclusion";
  const openRelated = M.ShowContext({
    panel: { kind: "related", preview: null },
  });
  const openConclusion = M.ShowContext({
    panel: { kind: "conclusion", editing: false },
  });
  const toggleClasses = "wb-btn wb-btn-outline wb-btn-small ip-context-trigger";

  return Dialog(h, {
    key: "investigation-context:" + ticket.id,
    props: {
      open: panel !== null && m.modal === null,
      modal: m.layout.mobile,
      disablePointerDismissal: !m.layout.mobile,
    },
    onEmit: {
      RequestedOpen: ({ triggerId }) =>
        triggerId === conclusionId ? openConclusion : openRelated,
      RequestedClose: () => M.ShowContext({ panel: null }),
      Settled: () => undefined,
    },
    view: (dialog) =>
      h.div.class("ip-context-actions").children(
        dialog
          .trigger(h.button.class(toggleClasses).attr("id", relatedId))
          .children("Related incidents", navCount(h, matches.length)),
        dialog
          .trigger(h.button.class(toggleClasses).attr("id", conclusionId))
          .children(
            "Investigation conclusion",
            status &&
              h.span
                .class("ip-context-status")
                .attr("title", draft ? "Draft in this tab" : undefined)
                .children(status),
          ),
        dialog.portal(h.div.class("wb-modal-host"))?.children(
          m.layout.mobile && dialog.backdrop(h.div.class("wb-modal-backdrop")),
          dialog.viewport(h.div.class("wb-modal-viewport")).children(
            dialog
              .popup(
                h.div.class(
                  "wb-dialog-panel",
                  "wb-sheet",
                  "ip-context-panel",
                  m.layout.mobile && "ip-context-mobile",
                ),
              )
              .children(
                h.div
                  .class("wb-dialog-header")
                  .children(
                    dialog.title(h.h2).children("Investigation context"),
                    dialog
                      .close(
                        h.button
                          .class("wb-btn wb-btn-ghost wb-btn-icon")
                          .attr("aria-label", "Close investigation context"),
                      )
                      .children(icon(h, "x")),
                  ),
                h.nav
                  .class("iw-section-nav", "ip-context-tabs")
                  .attr("aria-label", "Investigation context views")
                  .children(
                    h.button
                      .class("iw-section-link")
                      .attrs({
                        type: "button",
                        "aria-pressed": related ? "true" : "false",
                      })
                      .on("click", openRelated)
                      .children("Related incidents"),
                    h.button
                      .class("iw-section-link")
                      .attrs({
                        type: "button",
                        "aria-pressed": related ? "false" : "true",
                      })
                      .on("click", openConclusion)
                      .children("Conclusion"),
                  ),
                panel?.kind === "conclusion"
                  ? conclusionPanel(h, m, ticket, panel.editing)
                  : match
                    ? relatedPreview(h, match, inbox)
                    : h.section
                        .class("wb-sheet-body", "ip-context-body")
                        .children(
                          relatedList(h, ticket, matches, inbox, (id) =>
                            M.ShowContext({
                              panel: { kind: "related", preview: id },
                              focus: "related-preview-heading",
                            }),
                          ),
                        ),
              ),
          ),
        ),
      ),
  });
}

function relatedPreview(
  h: H<Msg>,
  { incident, matches }: ReturnType<typeof relatedIncidents>[number],
  inbox: Filters | undefined,
) {
  return [
    h.section
      .class(
        "wb-sheet-body",
        "ip-context-body",
        "ip-context-preview",
        "iw-evidence",
      )
      .children(
        button(h, {
          label: h.span
            .class("iw-line")
            .children(icon(h, "chevron-left"), "Back to matches"),
          variant: "ghost",
          size: "small",
          className: "ip-preview-back",
          onClick: M.ShowContext({
            panel: { kind: "related", preview: null },
            focus: "related-preview-" + incident.id,
          }),
        }),
        h.header
          .class("ip-context-preview-heading")
          .children(
            h.h3
              .attrs({ id: "related-preview-heading", tabindex: "-1" })
              .children(
                h.span.class("iw-id").children(incident.id),
                incident.title,
              ),
            h.div
              .class("ip-context-meta")
              .children(
                severityBadge(h, incident.severity),
                h.span
                  .class("iw-status", "iw-" + incident.status)
                  .children(incident.status),
              ),
          ),
        h.dl.children(
          h.div.children(
            h.dt.children("Matched on"),
            h.dd.children(matches.join(" · ")),
          ),
          h.div.children(
            h.dt.children("Device"),
            h.dd.children(incident.device || "Unknown"),
          ),
          h.div.children(
            h.dt.children("Opened"),
            h.dd.children(
              h.time
                .attr("datetime", new Date(incident.created).toISOString())
                .children(date(incident.created)),
            ),
          ),
        ),
        incident.openingMetric
          ? incidentMetricReading(h, incident.openingMetric)
          : incident.description && h.p.children(incident.description),
      ),
    h.footer.class("wb-dialog-footer").children(
      h.a
        .class("wb-btn", "wb-btn-primary")
        .attrs({
          href: incidentLink(incident.id, inbox),
          "aria-label": "Investigate " + incident.id,
        })
        .children(icon(h, "activity"), "Investigate"),
    ),
  ];
}
