import type { H } from "@dsiem/workbench-ui";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { M, type Model, type Msg } from "./model";
import type { Finding } from "./domain";
import { scopeText, stamp, type Investigation } from "./study";
import { select } from "./ui";
import { hypotheses } from "./hypotheses";

export const pinsFor = (m: Model, s: Investigation) =>
  (m.snapshot.workspace.pins ?? []).filter(
    (p) => p.incident === (s.ticket?.id ?? ""),
  );
const original = (p: Finding & { id?: number }) =>
  p.id === undefined ? p.filters : { ...p.filters, pin: String(p.id) };
const revisit = (p: Finding & { id?: number }) =>
  M.Study({ filters: original(p), replace: false });
const link = (p: Finding & { id: number }) =>
  "#telemetry?" + new URLSearchParams(original(p));
export function checks(h: H<Msg>, m: Model, s: Investigation) {
  return h.section.class("ip-stack").children(
    h.h2.children("Test explanations against the evidence"),
    h.p.children(
      "These deterministic checks compare ten-second means. They search from the end of the baseline through the focus, including earlier activity. A rise exceeds both the baseline peak and 125% of its mean. Timing is approximate.",
    ),
    h.div.class("ip-checks").children(
      hypotheses.map((test) => {
        const pinned = pinsFor(m, s).find(
          (p) => String(p.id) === s.filters.pin && p.filters.check === test.id,
        );
        const saved = pinned ?? m.checks[test.id];
        const stale =
          saved &&
          (saved.scope !== scopeText(s) ||
            saved.incident !== (s.ticket?.id ?? "") ||
            saved.filters.version !== s.filters.version);
        const sourceFilters = {
          ...saved?.filters,
          tracks: test.metrics.join(","),
          lens: "checks",
          zoom: "0",
        };
        return h.article.class("ip-stack").children(
          h.h3.children(test.title),
          h.small.children(test.metrics.join(" · ")),
          h.div.children(
            button(h, {
              label: saved ? "Run again" : "Run check",
              onClick: M.RunCheck({ id: test.id }),
              size: "small",
            }),
          ),
          saved &&
            h.div.class("ip-stack").children(
              stale &&
                h.strong.class("ip-warning").children("Earlier selection"),
              h.strong.children(saved.title),
              h.p.class("ip-text").children(saved.body),
              h.small.children(saved.scope + " · Revision " + saved.revision),
              h.div.class("ip-row").children(
                button(h, {
                  label: "Show source tracks",
                  size: "small",
                  onClick: M.Study({
                    filters: sourceFilters,
                    replace: false,
                  }),
                }),
                button(h, {
                  label: "Pin check",
                  size: "small",
                  disabled: m.saving,
                  onClick: M.Save({
                    change: {
                      kind: "pin",
                      finding: {
                        ...saved,
                        filters: { ...saved.filters, check: test.id },
                      },
                    },
                  }),
                }),
                stale &&
                  button(h, {
                    label: "Restore selection",
                    size: "small",
                    onClick: revisit(saved),
                  }),
              ),
            ),
        );
      }),
    ),
  );
}
export function trail(h: H<Msg>, m: Model, s: Investigation) {
  const pins = pinsFor(m, s);
  const note = pins
    .toReversed()
    .map((p) =>
      [p.title, p.body, p.scope, p.note, link(p)].filter(Boolean).join("\n"),
    )
    .join("\n\n");
  return h.section.class("ip-stack").children(
    h.div.class("ip-row").children(
      h.h2.children("Evidence trail"),
      h.div.class("iw-spacer"),
      s.ticket &&
        pins.length > 0 &&
        button(h, {
          label: "Draft incident handoff",
          disabled: pins.some(
            (p) => m.drafts[p.id] !== undefined && m.drafts[p.id] !== p.note,
          ),
          variant: "primary",
          onClick: M.Open({
            modal: { kind: "triage", ids: [s.ticket.id], patch: {}, note },
          }),
        }),
    ),
    h.p.children(
      s.ticket
        ? "These pins belong to " +
            s.ticket.id +
            ". Save interpretations before drafting a handoff."
        : "Fleet pins are shared across explorations. Draft a report or handoff from an individual pin. Nothing is sent to an incident until you save.",
      " Revisit opens the original selection against current data.",
    ),
    !pins.length &&
      h.p
        .class("ip-hint")
        .children(
          "Pin a reading, a log pattern or a hypothesis check to keep it here as you explore.",
        ),
    pins.map((p) => {
      const id = String(p.id),
        draft = m.drafts[id] ?? p.note,
        description = [p.title, p.body, p.scope, draft, link(p)]
          .filter(Boolean)
          .join("\n");
      return h.article
        .key(id)
        .class("ip-pin", "ip-stack")
        .children(
          h.div.class("ip-row").children(
            h.h3.children(p.title),
            h.div.class("iw-spacer"),
            button(h, {
              label: "Revisit",
              size: "small",
              onClick: revisit(p),
            }),
          ),
          h.small.children(
            "Saved " +
              stamp(p.at) +
              " UTC · Source revision " +
              p.revision +
              " · Current revision " +
              m.snapshot.revision,
          ),
          h.p.class("ip-text").children(p.body),
          h.small.children(p.scope),
          h.label.class("ip-stack").children(
            "Interpretation",
            h.textarea
              .attr("rows", "2")
              .attr(
                "placeholder",
                "What does this support, weaken or leave unresolved?",
              )
              .value(draft)
              .on("input", (e) => M.DraftNote({ id, note: e.value })),
          ),
          !s.ticket &&
            h.div.class("ip-row").children(
              button(h, {
                size: "small",
                label: "Draft new incident",
                onClick: M.Open({
                  modal: {
                    kind: "report",
                    fields: {
                      title: p.title,
                      description,
                      device:
                        p.filters.scope === "device"
                          ? (p.filters.device ?? "")
                          : "",
                      version: p.filters.version ?? "",
                      severity: "Unrated",
                      owner: "",
                    },
                  },
                }),
              }),
              select<Msg>(
                h,
                "Draft handoff for an existing incident",
                "",
                [
                  ["", "Draft handoff for…"],
                  ...m.snapshot.workspace.incidents.map(
                    (i) => [i.id, i.id + " · " + i.title] as const,
                  ),
                ],
                (id) =>
                  M.Open({
                    modal: id
                      ? {
                          kind: "triage",
                          ids: [id],
                          patch: {},
                          note: description,
                        }
                      : null,
                  }),
              ),
            ),
          h.div.class("ip-row").children(
            button(h, {
              label: "Save interpretation",
              size: "small",
              disabled: m.saving || draft === p.note,
              onClick: M.Save({
                change: { kind: "annotate", id: p.id, note: draft },
              }),
            }),
            h.details.children(
              h.summary.children("Remove pin"),
              button(h, {
                label: "Confirm removal",
                size: "small",
                disabled: m.saving,
                onClick: M.Save({ change: { kind: "unpin", id: p.id } }),
              }),
            ),
          ),
        );
    }),
  );
}
