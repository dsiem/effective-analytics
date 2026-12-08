import { searchSelect } from "./search-picker";
import type { H } from "@dsiem/workbench-ui";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import { M, type Model, type Msg } from "./model";
import { incidentQuotes } from "./discussion-navigation";
import type { Finding, Pin } from "./domain";
import { evidenceText } from "./summary";
import { studyFilters, stamp, type Investigation } from "./study";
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
function fleetActions(
  h: H<Msg>,
  m: Model,
  s: Investigation,
  included: readonly Pin[],
  dirty: boolean,
) {
  const note = evidenceText(included);
  const disabled = dirty || !included.length || m.saving;
  return h.section.class("ip-stack").children(
    h.div.class("ip-row").children(
      button(h, {
        label: "Draft new incident",
        disabled,
        variant: "primary",
        onClick: M.Open({
          modal: {
            kind: "report",
            source: "",
            generated: note,
            fields: {
              title: included[0]?.title ?? "",
              description: note,
              device: s.selected === "device" ? s.target : "",
              version: s.version,
              severity: "Unrated",
              owner: "",
            },
          },
        }),
      }),
      searchSelect(
        h,
        "Add to existing incident",
        "",
        [
          ["", "Add to existing incident…"],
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
                  source: "",
                  generated: note,
                }
              : null,
          }),
        { search: "incidents", disabled },
      ),
    ),
    dirty &&
      h.p
        .class("ip-warning")
        .children(
          "Save the selected pins’ interpretations before adding them to an incident.",
        ),
  );
}
export function trail(h: H<Msg>, m: Model, s: Investigation) {
  const incident = s.ticket?.id ?? "";
  const quotes = incidentQuotes(m.snapshot.workspace, incident);
  const pins = pinsFor(m, s);
  const included = pins.filter((p) => !m.omittedPins.includes(p.id));
  const dirty = included.some(
    (p) => m.drafts[p.id] !== undefined && m.drafts[p.id] !== p.note,
  );
  return h.section.class("ip-stack").children(
    h.h2.children("Evidence trail"),
    !!pins.length &&
      h.p
        .attr("aria-live", "polite")
        .children(
          included.length +
            " of " +
            pins.length +
            (pins.length === 1 ? " pin selected for " : " pins selected for ") +
            (s.ticket
              ? "the assignment summary and rule examples."
              : "incident reports, activity notes and rule examples."),
        ),
    !s.ticket && !!pins.length && fleetActions(h, m, s, included, dirty),
    h.details.class("ip-stack").children(
      h.summary.children("Draft a detection rule"),
      h.p.children(
        "Use selected pins and any saved conclusion in a rule draft. In the editor, label submitted observations to test the rule later.",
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
      (m.conclusionDrafts[incident] || dirty) &&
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
        searchSelect(
          h,
          "Add to existing rule",
          "",
          [
            ["", "Add to existing rule…"],
            ...m.snapshot.workspace.rules.map((r) => [r.id, r.name] as const),
          ],
          (id) => M.StartDefinition({ id }),
          { search: "rules", disabled: m.saving },
        ),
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
            h.label.class("ip-include").children(
              h.input
                .attr("type", "checkbox")
                .attr("aria-label", "Include " + p.title)
                .checked(!m.omittedPins.includes(p.id))
                .disabled(m.saving)
                .on("change", M.TogglePin({ id: p.id })),
              "Include",
            ),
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
