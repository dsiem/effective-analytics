import type { H } from "@dsiem/workbench-ui";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { M, type Model, type Msg } from "./model";
import { incidentQuotes } from "./discussion-navigation";
import type { Finding } from "./domain";
import { conclusionText } from "./conclusion";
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
const handoffKey = (s: Investigation) => s.ticket?.id ?? "";
export function handoffPanel(h: H<Msg>, m: Model, s: Investigation) {
  const pins = pinsFor(m, s);
  const key = handoffKey(s);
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
    [
      p.title,
      p.body,
      p.scope,
      "Saved " + stamp(p.at) + " UTC · Source revision " + p.revision,
      link(p),
    ].join("\n"),
  );
  const nextSteps = m.handoffNotes[key] ?? "";
  const conclusion = s.ticket?.conclusion
    ? conclusionText(s.ticket.conclusion.value)
    : "";
  const note = [
    ...(conclusion ? ["Investigation conclusion", conclusion] : []),
    ...(nextSteps.trim() ? ["Next steps", nextSteps] : []),
    ...(interpretations.length ? ["Findings", interpretations.join("\n")] : []),
    ...(sources.length ? ["Supporting evidence"] : []),
    ...sources,
  ].join("\n\n");
  const disabled =
    dirty || (!included.length && !conclusion && !nextSteps.trim()) || m.saving;
  return h.section
    .class("ip-stack")
    .attr("aria-label", "Handoff draft")
    .children(
      h.h3.children("Handoff draft"),
      conclusion &&
        h.details.children(
          h.summary.children("Saved conclusion included"),
          h.p.class("ip-text").children(conclusion),
        ),
      m.conclusionDrafts[key] &&
        h.p
          .class("ip-warning")
          .children(
            "Your conclusion has unsaved edits. Save them above to include them in this handoff.",
          ),
      h.small.children(
        "Saved in this tab · " +
          included.length +
          " of " +
          pins.length +
          " pins included",
      ),
      !pins.length &&
        h.p.children(
          "Pin a reading, log change or comparison to include it in your handoff.",
        ),
      pins.map((p) =>
        h.label.class("ip-include").children(
          h.input
            .attr("type", "checkbox")
            .attr("aria-label", "Include " + p.title + " in handoff")
            .checked(!m.omittedPins.includes(p.id))
            .disabled(m.saving)
            .on("change", M.ToggleHandoffPin({ id: p.id })),
          p.title,
        ),
      ),
      h.label.class("ip-stack").children(
        "Interpretation and next steps",
        h.textarea
          .class("wb-input")
          .attr("rows", "4")
          .attr("placeholder", "What should the next investigator do?")
          .value(nextSteps)
          .disabled(m.saving)
          .on("input", (e) => M.HandoffNote({ key, note: e.value })),
      ),
      dirty &&
        h.p
          .class("ip-warning")
          .children(
            "Save your edited pin interpretations before reviewing the handoff.",
          ),
      s.ticket
        ? button(h, {
            label: "Draft incident handoff",
            disabled,
            variant: "primary",
            onClick: M.Open({
              modal: {
                kind: "triage",
                ids: [s.ticket.id],
                patch: {},
                note,
                source: key,
                generated: note,
              },
            }),
          })
        : h.div.class("ip-stack").children(
            button(h, {
              label: "Draft new incident",
              disabled,
              variant: "primary",
              onClick: M.Open({
                modal: {
                  kind: "report",
                  source: key,
                  generated: note,
                  fields: {
                    title: included[0]?.title ?? "",
                    description: note,
                    device:
                      s.filters.scope === "device"
                        ? (s.filters.device ?? "")
                        : "",
                    version: s.filters.version ?? "",
                    severity: "Unrated",
                    owner: "",
                  },
                },
              }),
            }),
            !disabled &&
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
                          note,
                          source: key,
                          generated: note,
                        }
                      : null,
                  }),
              ),
          ),
      (nextSteps.length > 0 ||
        included.length !== pins.length ||
        Object.values(m.ticketDrafts).some((d) => d.modal.source === key)) &&
        h.details.children(
          h.summary.children("Discard handoff draft"),
          h.p.children(
            "This clears next steps and unsaved handoffs for this evidence trail, and selects all pins again. Pin notes stay intact.",
          ),
          button(h, {
            label: "Discard handoff",
            variant: "destructive",
            disabled: m.saving,
            onClick: M.DiscardHandoff({ key, ids: pins.map((p) => p.id) }),
          }),
        ),
    );
}
export function trail(h: H<Msg>, m: Model, s: Investigation) {
  const quotes = incidentQuotes(m.snapshot.workspace, handoffKey(s));
  const pins = pinsFor(m, s);
  return h.section.class("ip-stack").children(
    h.h2.children("Evidence trail"),
    h.details.class("ip-stack").children(
      h.summary.children("Draft a detection rule"),
      h.p.children(
        "Bring the saved conclusion and pins selected for handoff into a rule draft. In the editor, label submitted observations to test the rule later.",
      ),
      quotes.length > 0 &&
        h.details.children(
          h.summary.children("Include incident comments"),
          quotes.map((q) =>
            h.label.class("ip-include").children(
              h.input
                .attr("type", "checkbox")
                .checked(m.commentDrafts["example:" + q.id] === "yes")
                .on(
                  "change",
                  M.CommentDraft({
                    key: "example:" + q.id,
                    text:
                      m.commentDrafts["example:" + q.id] === "yes" ? "" : "yes",
                  }),
                ),
              q.label,
            ),
          ),
        ),
      (m.conclusionDrafts[handoffKey(s)] ||
        pins.some(
          (p) =>
            !m.omittedPins.includes(p.id) &&
            m.drafts[p.id] !== undefined &&
            m.drafts[p.id] !== p.note,
        )) &&
        h.p
          .class("ip-warning")
          .children(
            "Only saved edits will be included. Save any changes to the conclusion or pin notes first.",
          ),
      h.div.class("ip-row").children(
        button(h, {
          label: "Draft new rule",
          disabled: m.saving,
          onClick: M.StartDefinition({ id: "" }),
        }),
        select<Msg>(
          h,
          "Add to existing rule",
          "",
          [
            ["", "Add to existing rule…"],
            ...m.snapshot.workspace.rules.map((r) => [r.id, r.name] as const),
          ],
          (id) => M.StartDefinition({ id }),
        ).disabled(m.saving),
      ),
    ),
    h.p.children(
      s.ticket
        ? "These pins belong to " + s.ticket.id + "."
        : "Fleet pins are shared across explorations.",
      " Revisit opens the original selection against current data.",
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
        draft = m.drafts[id] ?? p.note;
      return h.article
        .key(id)
        .class("ip-pin", "ip-stack")
        .children(
          h.div.class("ip-row").children(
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
          m.draftBases[id] !== undefined &&
            m.draftBases[id] !== p.note &&
            h.p
              .class("ip-warning")
              .children(
                "The saved interpretation changed. Saving will replace it. Current: " +
                  p.note,
              ),
          h.div.class("ip-row").children(
            button(h, {
              label: "Save interpretation",
              disabled: m.saving || draft === p.note,
              onClick: M.Save({
                change: { kind: "annotate", id: p.id, note: draft },
              }),
            }),
            button(h, {
              label: "Discard interpretation draft",
              disabled: m.saving || m.drafts[id] === undefined,
              onClick: M.DiscardPinNote({ id }),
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
