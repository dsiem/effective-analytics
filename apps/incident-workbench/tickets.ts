import { assignee } from "./assignee";
import { claim } from "./assignment";
import { activity, linkedText } from "./discussion-view";
import type { Child, H } from "@dsiem/workbench-ui";
import { icon, selectField } from "@dsiem/ui-controls";
import {
  button,
  dialog,
  dialogHeader,
} from "@dsiem/workbench-ui/workspace-frame";
import {
  units,
  severities,
  statuses,
  resolutions,
  lineage,
  versions,
  type Incident,
} from "./domain";
import { investigationSummary } from "./summary";
import { ticketDraftKey, ticketBaseline, hasTicketEdits } from "./drafts";
import { incidentLink, M, type Model, type Msg, type Modal } from "./model";
import { date, field, options, severityBadge, ownerBadge } from "./ui";

export const newReport = M.Open({
  modal: {
    kind: "report",
    fields: {
      title: "",
      description: "",
      device: "",
      version: "",
      severity: "Unrated",
      owner: "",
    },
  },
});
export const openTickets = (ids: readonly string[]) =>
  M.Open({ modal: { kind: "triage", ids, patch: {}, note: "" } });

const keep = ["*", "Keep current"] as const;
export function ticketDialog(
  h: H<Msg>,
  m: Model,
  d: Exclude<Modal, { kind: "editor" }>,
) {
  const changed = hasTicketEdits(d);
  const recoveryKey =
    d.kind === "report" ? "" : d.ids.length === 1 ? d.ids[0] : undefined;
  const previous =
    recoveryKey === undefined ? undefined : m.recoveredNotes[recoveryKey];
  const recover =
    recoveryKey !== undefined &&
    previous?.trim() &&
    button(h, {
      label: "Insert previous draft notes",
      disabled: m.saving,
      onClick: M.EditTicket({
        recovered: recoveryKey,
        modal:
          d.kind === "report"
            ? {
                ...d,
                fields: {
                  ...d.fields,
                  description: [d.fields.description, previous]
                    .filter(Boolean)
                    .join("\n\n"),
                },
              }
            : { ...d, note: [d.note, previous].filter(Boolean).join("\n\n") },
      }),
    });
  const discard = M.DiscardTicket();
  const close = M.Open({ modal: null });
  const input = (
    label: string,
    value: string,
    change: (v: string) => Msg,
    placeholder = "",
    multi = false,
  ) =>
    field(
      h,
      label,
      multi
        ? h.textarea
            .attr(
              "rows",
              label === "Activity note" && value.includes("\n") ? "10" : "4",
            )
            .attr("placeholder", placeholder)
            .value(value)
            .on("input", (e) => change(e.value))
        : h.input
            .attr("placeholder", placeholder)
            .value(value)
            .on("input", (e) => change(e.value)),
    );
  const menuField = (label: string, control: Child<Msg>) =>
    h.div
      .class("wb-field")
      .children(h.span.class("wb-field-label").children(label), control);
  const menu = (
    label: string,
    value: string,
    choices: readonly (readonly [string, string])[],
    change: (value: string) => Msg,
  ) =>
    menuField(
      label,
      selectField(h, label, value, Object.fromEntries(choices), change),
    );
  const savedDraft = m.ticketDrafts[ticketDraftKey(d)];
  const stale =
    savedDraft && savedDraft.baseline !== ticketBaseline(d, m.snapshot);
  const changedEvidence = d.regeneration !== undefined;
  const draftNotice =
    (stale || changedEvidence) &&
    h.div.class("ip-stack").children(
      stale &&
        h.p
          .class("ip-warning")
          .attr("role", "alert")
          .children(
            "This incident changed while you were drafting. Review its current status and assignee before applying your draft.",
          ),
      stale &&
        button(h, {
          label: "Use draft with current incident",
          onClick: M.RebaseTicket(),
        }),
      changedEvidence &&
        h.p
          .class("ip-warning")
          .attr("role", "alert")
          .children(
            "The selected evidence changed. This draft may contain older findings or excluded evidence. Choose which version to use before saving.",
          ),
      changedEvidence &&
        button(h, {
          label: "Rebuild from selected evidence",
          onClick: M.ResolveEvidence({ regenerate: true }),
        }),
      changedEvidence &&
        button(h, {
          label: "Keep edited draft as written",
          onClick: M.ResolveEvidence({ regenerate: false }),
        }),
    );

  const error =
    m.error && h.p.class("iw-error").attr("role", "alert").children(m.error);
  const actions = (label: string, save: Msg, disabled = false) =>
    m.confirmingDiscard
      ? h.div.class("iw-actions").children(
          h.strong.attr("role", "alert").children("Discard unsaved changes?"),
          button(h, {
            label: "Keep editing",
            onClick: M.ConfirmDiscard({ show: false }),
          }),
          button(h, {
            label: "Discard changes",
            variant: "destructive",
            onClick: discard,
          }),
        )
      : h.div.class("iw-actions").children(
          button(h, {
            label: "Close draft",
            onClick: close,
            disabled: m.saving,
          }),
          button(h, {
            label: "Discard draft",
            onClick: M.ConfirmDiscard({ show: true }),
            disabled: m.saving,
          }),
          button(h, {
            label,
            variant: "primary",
            onClick: save,
            disabled: disabled || m.saving || !!stale || changedEvidence,
          }),
        );
  if (d.kind === "report") {
    const f = d.fields;
    const set = (patch: Partial<typeof f>) =>
      M.EditTicket({ modal: { ...d, fields: { ...f, ...patch } } });
    return dialog(h, {
      id: "report",
      className: "wb-dialog-panel iw-dialog",
      onClose: close,
      children: (title) => [
        dialogHeader(h, {
          title: title.children("Report incident"),
          onClose: close,
        }),
        h.div.class("iw-form").children(
          input(
            "Title",
            f.title,
            (v) => set({ title: v }),
            "Defaults to the first line of your report",
          ),
          input(
            "Description",
            f.description,
            (v) => set({ description: v }),
            "What happened? Include any symptoms or impact.",
            true,
          ),
          recover,
          h.div.class("iw-pair").children(
            input("Device", f.device, (v) => set({ device: v }), "Optional"),
            input(
              "Software version",
              f.version,
              (v) => set({ version: v }),
              "Optional",
            ),
          ),
          h.div.class("iw-pair").children(
            menu("Severity", f.severity, options(severities), (v) =>
              set({ severity: severities.find((s) => s === v) ?? "Unrated" }),
            ),
            menuField(
              "Assignee",
              assignee(
                h,
                m.snapshot.workspace.incidents,
                "Assignee",
                f.owner,
                (v) => set({ owner: v }),
              ),
            ),
          ),
          draftNotice,
          error,
          actions(
            "Create incident",
            M.Save({ change: { kind: "report", fields: f } }),
            !f.title.trim() && !f.description.trim(),
          ),
        ),
      ],
    });
  }
  const one =
    d.ids.length === 1
      ? m.snapshot.workspace.incidents.find((i) => i.id === d.ids[0])
      : undefined;
  const patch = d.patch;
  const set = (p: typeof patch) => M.EditTicket({ modal: { ...d, patch: p } });
  const { status, severity, owner } = patch;
  const assigning = one && owner && owner !== one.owner;
  const pins = one
    ? (m.snapshot.workspace.pins ?? []).filter(
        (p) => p.incident === one.id && !m.omittedPins.includes(p.id),
      )
    : [];
  const summary =
    one && (assigning || d.includedSummary)
      ? investigationSummary(one, pins)
      : "";
  const unsaved =
    one &&
    (m.conclusionDrafts[one.id] ||
      pins.some(
        (p) => m.drafts[p.id] !== undefined && m.drafts[p.id] !== p.note,
      ));
  const included = !!d.includedSummary && !!d.note.trim();
  return dialog(h, {
    id: "triage",
    className: "wb-dialog-panel iw-dialog iw-detail",
    onClose: close,
    children: (title) => [
      dialogHeader(h, {
        title: title.children(
          one?.id ?? "Triage " + d.ids.length + " incidents",
        ),
        onClose: close,
      }),
      h.div.class("iw-review").children(
        one
          ? h.div
              .class("iw-inspect")
              .children(...inspection(h, one, m, changed, true))
          : h.section.class("iw-inspect iw-batch").children(
              h.h2.children("Selected incidents"),
              h.p.children(
                "Changes and the activity note apply to every incident below.",
              ),
              m.snapshot.workspace.incidents
                .filter((i) => d.ids.includes(i.id))
                .map((i) =>
                  h.div.children(
                    h.span.class("iw-id").children(i.id),
                    h.strong.children(i.title),
                    h.span.children(
                      i.status +
                        " · " +
                        i.severity +
                        " · " +
                        (i.owner || "Unassigned"),
                    ),
                  ),
                ),
            ),
        h.div.class("iw-form").children(
          h.h2.children("Triage incident"),
          h.div.class("iw-pair iw-three").children(
            menu(
              "Status",
              status ?? one?.status ?? "*",
              [...(one ? [] : [keep]), ...options(statuses)],
              (v) => {
                const rest = { ...patch };
                delete rest.status;
                if (v !== "Resolved") delete rest.resolution;
                const value = statuses.find((s) => s === v);
                return set(value ? { ...rest, status: value } : rest);
              },
            ),
            menu(
              "Severity",
              severity ?? one?.severity ?? "*",
              [...(one ? [] : [keep]), ...options(severities)],
              (v) => {
                const rest = { ...patch };
                delete rest.severity;
                const value = severities.find((s) => s === v);
                return set(value ? { ...rest, severity: value } : rest);
              },
            ),
            menuField(
              "Assignee",
              assignee(
                h,
                m.snapshot.workspace.incidents,
                "Assignee",
                owner ?? one?.owner ?? "*",
                (v) => {
                  const rest = { ...patch };
                  delete rest.owner;
                  return set(v === "*" ? rest : { ...rest, owner: v });
                },
                { fallback: one ? undefined : "Keep current" },
              ),
            ),
          ),
          (status ?? one?.status) === "Resolved" &&
            menu(
              "Resolution",
              patch.resolution ??
                (one ? (one.resolution ?? "Unspecified") : "*"),
              [
                ...(one
                  ? []
                  : [["*", "Keep existing or mark unspecified"] as const]),
                ...options(resolutions),
              ],
              (v) => {
                const next = { ...patch };
                const value = resolutions.find((r) => r === v);
                if (value) next.resolution = value;
                else delete next.resolution;
                return set(next);
              },
            ),
          assigning &&
            h.div.class("ip-stack").children(
              button(h, {
                label: "Include investigation summary",
                disabled: m.saving || included,
                onClick: M.EditTicket({
                  modal: {
                    ...d,
                    includedSummary: summary,
                    note: [d.note, summary].filter(Boolean).join("\n\n"),
                  },
                }),
              }),
              h.small
                .class("wb-caption")
                .children(
                  included
                    ? "Review or edit the summary in the activity note below."
                    : "Adds the opening report, any saved conclusion and " +
                        pins.length +
                        " selected " +
                        (pins.length === 1 ? "pin" : "pins") +
                        " to the note.",
                ),
              unsaved &&
                !included &&
                h.small
                  .class("ip-warning")
                  .children(
                    "Unsaved changes to the conclusion or pin notes will be left out.",
                  ),
            ),
          included &&
            d.includedSummary !== summary &&
            h.p
              .class("ip-warning")
              .children(
                "The saved investigation or selected evidence changed. Review the copied summary before saving.",
              ),
          recover,
          input(
            "Activity note",
            d.note,
            (note) => {
              const modal = { ...d, note };
              if (!note.trim()) delete modal.includedSummary;
              return M.EditTicket({ modal });
            },
            "Optional findings or next steps",
            true,
          ),
          (owner ?? one?.owner)?.endsWith("Agent") &&
            h.p
              .class("wb-caption")
              .children(
                "Assignment adds the incident to the agent’s queue. An external worker must pick it up.",
              ),
          changed &&
            h.div.class("iw-summary").children(
              h.strong.children("Pending changes"),
              Object.entries(patch).map(([key, value]) =>
                h.div.children(
                  key === "owner"
                    ? "Assignee"
                    : key.charAt(0).toUpperCase() + key.slice(1),
                  " · ",
                  value || "Unassigned",
                ),
              ),
              d.note.trim() && h.div.children("Add activity note"),
            ),
        ),
      ),
      draftNotice,
      error,
      actions(
        "Save changes",
        M.Save({ change: { kind: "triage", ids: d.ids, patch, note: d.note } }),
        !changed,
      ),
    ],
  });
}
function reading(h: H<Msg>, signal: NonNullable<Incident["openingMetric"]>) {
  const { metric, value, previous } = signal;
  const max = Math.max(value, previous, 1);
  const delta = previous ? (value - previous) / previous : null;
  return h.div.class("iw-reading").children(
    h.div.class("iw-line").children(
      h.strong.children(metric),
      delta !== null &&
        h.span.children(
          new Intl.NumberFormat(undefined, {
            style: "percent",
            maximumFractionDigits: 1,
            signDisplay: "exceptZero",
          }).format(delta) + " from previous",
        ),
    ),
    (
      [
        ["At opening", value],
        ["Previous", previous],
      ] as const
    ).map(([label, n]) =>
      h.div.class("iw-measure").children(
        h.span.children(label),
        h.span
          .class("iw-track")
          .attr("aria-hidden", "true")
          .children(h.span.style({ width: (100 * n) / max + "%" })),
        h.strong.children(n + units[metric]),
      ),
    ),
  );
}
export function inspection(
  h: H<Msg>,
  i: Incident,
  m: Model,
  editing = false,
  readOnly = false,
) {
  const investigate =
    !editing &&
    !m.saving &&
    !(m.path === "telemetry" && m.filters.incident === i.id);
  const links = (text: string) => linkedText(h, text, !editing && !m.saving);
  const { workspace } = m.snapshot;
  const source = i.detection;
  const rules =
    source && i.ruleId
      ? (versions(workspace, i.ruleId).find(
          (v) => v.number === source.familyVersion,
        )?.rules ?? [])
      : workspace.rules;
  const path = i.ruleId ? lineage(rules, i.ruleId) : [];
  return [
    h.section.class("iw-evidence").children(
      h.div
        .class("iw-line")
        .children(
          severityBadge(h, i.severity),
          h.span.class("iw-status", "iw-" + i.status).children(i.status),
          i.resolution,
        ),
      h.h2.children(
        investigate && !m.modal
          ? h.a
              .class("iw-preview-title")
              .attr("href", incidentLink(i.id, m.filters))
              .children(i.title)
          : i.title,
      ),
      h.time.children((source ? "Detected " : "Reported ") + date(i.created)),
      investigate &&
        !!m.modal &&
        h.a
          .class("wb-btn wb-btn-outline wb-btn-default")
          .attr(
            "href",
            incidentLink(i.id, m.path === "inbox" ? m.filters : undefined),
          )
          .on("click", M.Open({ modal: null }))
          .children(icon(h, "activity"), "Investigate telemetry"),
      h.dl.children(
        h.div.children(
          h.dt.children("Assignee"),
          h.dd
            .class("iw-assignee")
            .children(
              ownerBadge(h, i.owner),
              !editing && !m.modal && claim(h, m, i),
            ),
        ),
        h.div.children(
          h.dt.children(
            source
              ? `External detection · family v${source.familyVersion}`
              : "Source",
          ),
          h.dd.children(
            path.length
              ? path.map((rule, index) =>
                  h.span.children(
                    index > 0 && " › ",
                    h.a
                      .attr(
                        "href",
                        "#rule/" +
                          rule.id +
                          (m.filters.days === "7" ? "?days=7" : ""),
                      )
                      .attr("target", editing ? "_blank" : undefined)
                      .attr(
                        "title",
                        editing
                          ? "Open rule in a new tab to keep your draft"
                          : source
                            ? "Open the current rule"
                            : undefined,
                      )
                      .children(rule.name),
                  ),
                )
              : (i.ruleId ?? "Human report"),
          ),
        ),
        [
          ...(source
            ? [
                ["Reported pipeline", source.pipeline],
                ["Job revision", source.jobRevision],
                ["Source ID", source.sourceId],
              ]
            : []),
          ["Device", i.device],
          ["Software version", i.version],
        ].map(([label, value]) =>
          h.div.children(
            h.dt.children(label),
            h.dd.children(value || "Unknown"),
          ),
        ),
      ),
      i.description &&
        h.h3.children(i.ruleId ? "Triggering evidence" : "Report"),
      i.openingMetric && reading(h, i.openingMetric),
      i.description &&
        (i.openingMetric
          ? h.details.children(
              h.summary.children("Recorded evidence"),
              h.p.class("iw-signal").children(links(i.description)),
            )
          : h.p.class(i.ruleId && "iw-signal").children(links(i.description))),
    ),
    activity(h, m, i, readOnly, !editing),
  ];
}
