import { searchSelect } from "./search-picker";
import type { H } from "@dsiem/workbench-ui";
import { button } from "@dsiem/workbench-ui/workspace-frame";
import {
  conclusionFields,
  conclusionText,
  emptyConclusion,
} from "./conclusion";
import { incidentQuotes } from "./discussion-navigation";
import type { Incident } from "./domain";
import { M, type Model, type Msg } from "./model";
import { field } from "./ui";

export function conclusionPanel(
  h: H<Msg>,
  m: Model,
  ticket: Incident,
  editing: boolean,
) {
  const { id } = ticket;
  const quotes = incidentQuotes(m.snapshot.workspace, id);
  const selectedQuote = quotes.find(
    (q) => String(q.id) === m.commentDrafts["quote:" + id],
  );
  const saved = ticket.conclusion?.value ?? emptyConclusion;
  const baseline = ticket.conclusion?.revision ?? 0;
  const draft = m.conclusionDrafts[id];
  const value = draft?.conclusion ?? saved;
  const stale = draft && draft.baseline !== baseline;
  const summary = conclusionText(saved);
  const changed = conclusionFields.some(
    ([key]) => value[key].trim() !== saved[key].trim(),
  );
  const error = m.conclusionError?.id === id && m.conclusionError.text;
  const edit = M.ShowContext({
    panel: { kind: "conclusion", editing: true },
    focus: "conclusion-hypothesis",
  });
  const read = M.ShowContext({
    panel: { kind: "conclusion", editing: false },
    focus: "conclusion-heading",
  });
  const heading = h.h3
    .attrs({ id: "conclusion-heading", tabindex: "-1" })
    .children("Investigation conclusion");
  if (!editing) {
    return [
      h.section.class("wb-sheet-body", "ip-context-body").children(
        heading,
        draft && h.small.children("Draft in this tab"),
        summary
          ? h.dl.class("ip-conclusion-read").children(
              conclusionFields.flatMap(([key, label]) => {
                const text = saved[key].trim();
                return text
                  ? [
                      h.div
                        .key(key)
                        .children(h.dt.children(label), h.dd.children(text)),
                    ]
                  : [];
              }),
            )
          : h.p.children("No conclusion saved."),
      ),
      h.footer.class("wb-dialog-footer").children(
        button(h, {
          label: draft
            ? "Resume draft"
            : summary
              ? "Edit conclusion"
              : "Write conclusion",
          onClick: edit,
        }),
      ),
    ];
  }
  return [
    h.section.class("wb-sheet-body", "ip-context-body").children(
      heading,
      stale &&
        h.div.class("ip-stack").children(
          h.p
            .attr("role", "alert")
            .children(
              "The shared conclusion changed. Review it before saving your draft.",
            ),
          h.p
            .class("ip-text")
            .children(summary || "The saved conclusion is empty."),
          h.div.children(
            button(h, {
              label: "Keep my draft",
              disabled: m.saving,
              onClick: M.EditConclusion({
                id,
                draft: { baseline, conclusion: value },
              }),
            }),
          ),
        ),
      h.div.class("ib-conclusion-fields").children(
        conclusionFields.map(([key, label]) =>
          field(
            h,
            label,
            h.textarea
              .class("wb-input")
              .attrs({ rows: "2", id: "conclusion-" + key })
              .disabled(m.saving)
              .value(value[key])
              .on("input", (e) => {
                const conclusion = { ...value, [key]: e.value };
                const unchanged = conclusionFields.every(
                  ([field]) => conclusion[field] === saved[field],
                );
                return M.EditConclusion({
                  id,
                  draft: unchanged
                    ? null
                    : { baseline: draft?.baseline ?? baseline, conclusion },
                });
              }),
          ).key(key),
        ),
      ),
      quotes.length > 0 &&
        h.details.children(
          h.summary.children("Quote an incident comment"),
          searchSelect(
            h,
            "Choose a comment",
            m.commentDrafts["quote:" + id] ?? "",
            [
              ["", "Choose a comment…"],
              ...quotes.map((q) => [String(q.id), q.label] as const),
            ],
            (text) => M.CommentDraft({ key: "quote:" + id, text }),
            { search: "comments" },
          ),
          selectedQuote &&
            h.div.class("ip-stack").children(
              h.p.class("ip-text").children(selectedQuote.quote),
              h.div.class("ip-row").children(
                conclusionFields.map(([key, label]) =>
                  button(h, {
                    label: "Add to " + label.toLowerCase(),
                    disabled:
                      m.saving || value[key].includes(selectedQuote.quote),
                    onClick: M.EditConclusion({
                      id,
                      draft: {
                        baseline: draft?.baseline ?? baseline,
                        conclusion: {
                          ...value,
                          [key]: [value[key], selectedQuote.quote]
                            .filter(Boolean)
                            .join("\n\n"),
                        },
                      },
                    }),
                  }),
                ),
              ),
            ),
        ),
      h.small.children(
        "Saving records the conclusion in Activity and includes it in the assignment summary.",
      ),
    ),
    h.footer.class("wb-dialog-footer", "ip-conclusion-actions").children(
      error && h.p.class("iw-error").attr("role", "alert").children(error),
      button(h, {
        label: "View saved",
        variant: "ghost",
        onClick: read,
      }),
      draft &&
        button(h, {
          label: "Discard conclusion draft",
          variant: "ghost",
          disabled: m.saving,
          onClick: M.EditConclusion({ id, draft: null, discard: true }),
        }),
      button(h, {
        label:
          changed && !conclusionText(value)
            ? "Clear saved conclusion"
            : "Save conclusion",
        variant: "primary",
        disabled: m.saving || !changed || !!stale,
        onClick: M.Save({
          change: { kind: "conclusion", id, baseline, conclusion: value },
        }),
      }),
    ),
  ];
}
