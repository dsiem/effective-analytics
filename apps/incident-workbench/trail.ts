import type { H } from "@dsiem/workbench-ui";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { M, type Model, type Msg } from "./model";
import type { Finding } from "./domain";
import { studyFilters, stamp, type Investigation } from "./study";
import { select } from "./ui";
import { checkKey, hypotheses } from "./hypotheses";

export const pinsFor = (m: Model, s: Investigation) =>
  (m.snapshot.workspace.pins ?? []).filter(
    (p) => p.incident === (s.ticket?.id ?? ""),
  );
const original = (p: Finding & { id?: number }) =>
  p.id === undefined ? p.filters : { ...p.filters, pin: String(p.id) };
const revisit = (p: Finding & { id?: number }, s: Investigation) =>
  M.Study({
    filters: {
      ...original(p),
      ...(s.filters.inbox !== undefined ? { inbox: s.filters.inbox } : {}),
    },
    replace: false,
    destination: "panel",
  });
const link = (p: Finding & { id: number }) =>
  "#telemetry?" + new URLSearchParams(original(p));
export function checks(h: H<Msg>, m: Model, s: Investigation) {
  const available = hypotheses.filter((test) =>
    test.metrics.every((name) =>
      s.signals.some((signal) => signal.name === name),
    ),
  );
  if (!available.length)
    return h.p.children(
      "No automated latency check has all its required signals in this window. Compare the available readings or inspect log changes.",
    );
  const current: Model["filters"] = studyFilters(s);
  return h.section.class("ip-stack").children(
    h.h2.children("Test hypotheses"),
    h.details.children(
      h.summary.children("How the latency checks work"),
      h.p.children(
        "Checks compare ten-second means from the end of the baseline through focus. A rise exceeds the baseline peak and 125% of its mean. Timing alone cannot establish cause. Log filters do not affect these checks.",
      ),
    ),
    h.div.class("ip-checks").children(
      available.map((test) => {
        const pinned = pinsFor(m, s).find(
          (p) => String(p.id) === s.filters.pin && p.filters.check === test.id,
        );
        const saved = pinned ?? m.checks[checkKey(s, test.id)];
        const stale =
          saved &&
          [
            "scope",
            "device",
            "version",
            "from",
            "to",
            "baselineFrom",
            "baselineTo",
          ].some((key) => (saved.filters[key] ?? "") !== (current[key] ?? ""));
        const sourceFilters = {
          ...saved?.filters,
          ...(s.filters.inbox !== undefined ? { inbox: s.filters.inbox } : {}),
          tracks: test.metrics.join(","),
          lens: "timeline",
          sequence: "0",
          zoom: "0",
        };
        return h.article.class("ip-stack").children(
          h.h3.children(test.title),
          h.small.children(test.metrics.join(" · ")),
          h.div.children(
            button(h, {
              label: saved ? "Run again" : "Run check",
              onClick: M.RunCheck({ id: test.id }),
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
                  onClick: M.Study({
                    filters: sourceFilters,
                    destination: "panel",
                    replace: false,
                  }),
                }),
                button(h, {
                  label: "Pin check",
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
                    onClick: revisit(saved, s),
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
  const included = pins
    .filter((p) => !m.omittedPins.includes(p.id))
    .toReversed();
  const dirty = included.some(
    (p) => m.drafts[p.id] !== undefined && m.drafts[p.id] !== p.note,
  );
  const interpretations = included
    .filter((p) => p.note.trim())
    .map((p) => p.title + " · " + p.note);
  const sources = included.map((p) =>
    [p.title, p.body, p.scope, link(p)].join("\n"),
  );
  const note = [
    ...(interpretations.length
      ? ["Findings", interpretations.join("\n"), "Supporting evidence"]
      : []),
    ...sources,
  ].join("\n\n");
  return h.section.class("ip-stack").children(
    h.div.class("ip-row").children(
      h.h2.children("Evidence trail"),
      h.div.class("iw-spacer"),
      s.ticket &&
        pins.length > 0 &&
        button(h, {
          label: "Draft incident handoff",
          disabled: dirty || !included.length || m.saving,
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
            (pins.length
              ? ". " +
                included.length +
                " of " +
                pins.length +
                " selected for this handoff. Excluded pins stay in the trail. Reloading selects all pins."
              : ".")
        : "Fleet pins are shared across explorations. Draft a report or handoff from an individual pin. Nothing is sent to an incident until you save.",
      " Revisit opens the original selection against current data.",
    ),
    dirty &&
      s.ticket &&
      h.p
        .class("ip-warning")
        .attr("role", "status")
        .children(
          "Save your edited interpretations to include them in the handoff.",
        ),
    !pins.length &&
      h.p
        .class("ip-hint")
        .children(
          "Pin a reading, a log pattern or a hypothesis check to keep it here as you explore.",
        ),
    !pins.length &&
      h.div.class("ip-row").children(
        button(h, {
          label: "Inspect timeline",
          onClick: M.Study({
            filters: { ...m.filters, lens: "timeline" },
            replace: false,
            destination: "panel",
          }),
        }),
        button(h, {
          label: "Explore log changes",
          onClick: M.Study({
            filters: { ...m.filters, lens: "changes" },
            replace: false,
            destination: "panel",
          }),
        }),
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
            s.ticket &&
              h.label.class("ip-include").children(
                h.input
                  .attr("type", "checkbox")
                  .attr("aria-label", "Include " + p.title + " in handoff")
                  .checked(!m.omittedPins.includes(p.id))
                  .on("change", M.ToggleHandoffPin({ id: p.id })),
                "Include",
              ),
            h.h3.children(p.title),
            h.div.class("iw-spacer"),
            button(h, {
              label: "Revisit",
              onClick: revisit(p, s),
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
              .class("wb-input")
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
              disabled: m.saving || draft === p.note,
              onClick: M.Save({
                change: { kind: "annotate", id: p.id, note: draft },
              }),
            }),
            h.details.children(
              h.summary.children("Remove pin"),
              button(h, {
                label: "Confirm removal",
                disabled: m.saving,
                onClick: M.Save({ change: { kind: "unpin", id: p.id } }),
              }),
            ),
          ),
        );
    }),
  );
}
