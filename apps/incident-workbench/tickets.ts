import { assignee } from "./people";
import { claim } from "./assignment";
import { activity, linkedText } from "./discussion-view";
import { relatedLinks } from "./related";
import type { Child, H } from "@dsiem/workbench-ui";
import { icon } from "@dsiem/ui-controls";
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
import {
  type TicketDraft,
  ticketDraftKey,
  ticketBaseline,
  hasTicketEdits,
  openTicket,
} from "./drafts";
import { incidentLink, M, type Model, type Msg } from "./model";
import { date, field, menuField, select, options, severityBars } from "./ui";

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
export function incidentDetails(
  h: H<Msg>,
  m: Model,
  incident: Incident,
  navigation: readonly Child<Msg>[] = [],
) {
  const source = m.details?.id === incident.id ? m.details.source : undefined;
  const draft = openTicket(m, {
    kind: "triage",
    ids: [incident.id],
    patch: {},
    note: "",
    ...(source !== undefined && { source }),
  });
  return ticketEditor(h, m, draft, { incident, navigation });
}

export function ticketEditor(
  h: H<Msg>,
  m: Model,
  d: TicketDraft,
  sidebar?: { incident: Incident; navigation: readonly Child<Msg>[] },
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
        draft:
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
  const key = ticketDraftKey(d);
  const discard = M.DiscardTicket({ draft: d });
  const close = sidebar ? M.ToggleDetails() : M.Open({ modal: null });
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
            .class("wb-input")
            .attr("aria-label", label)
            .attr(
              "rows",
              label === "Activity note" && value.includes("\n") ? "10" : "4",
            )
            .attr("placeholder", placeholder)
            .value(value)
            .on("input", (e) => change(e.value))
        : h.input
            .class("wb-input")
            .attr("placeholder", placeholder)
            .value(value)
            .on("input", (e) => change(e.value)),
    );
  const menu = (
    label: string,
    value: string,
    choices: readonly (readonly [string, string])[],
    change: (value: string) => Msg,
    marker?: Child<Msg>,
  ) => {
    const control = select(h, label, value, choices, change);
    return menuField(
      h,
      label,
      marker
        ? h.div.class("iw-marked-select").children(marker, control)
        : control,
    );
  };
  const savedDraft = m.ticketDrafts[key];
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
            "This incident changed while you were drafting. ",
            sidebar
              ? "Currently " +
                  [
                    sidebar.incident.status,
                    sidebar.incident.resolution,
                    sidebar.incident.severity,
                    sidebar.incident.owner || "Unassigned",
                  ]
                    .filter(Boolean)
                    .join(" · ")
              : "Review the selected incidents before applying your draft.",
          ),
      stale &&
        button(h, {
          label: "Use draft with current incident",
          onClick: M.RebaseTicket({ draft: d }),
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
          onClick: M.ResolveEvidence({ draft: d, regenerate: true }),
        }),
      changedEvidence &&
        button(h, {
          label: "Keep edited draft as written",
          onClick: M.ResolveEvidence({ draft: d, regenerate: false }),
        }),
    );

  const error =
    m.error && h.p.class("iw-error").attr("role", "alert").children(m.error);
  const actions = (label: string, save: Msg, disabled = false) =>
    m.confirmingDiscard === key
      ? h.div.class("iw-actions").children(
          h.strong.attr("role", "alert").children("Discard unsaved changes?"),
          button(h, {
            label: "Keep editing",
            onClick: M.ConfirmDiscard({ key: null }),
          }),
          button(h, {
            label: "Discard changes",
            variant: "destructive",
            onClick: discard,
          }),
        )
      : h.div.class("iw-actions").children(
          !sidebar &&
            button(h, {
              label: "Close draft",
              onClick: close,
              disabled: m.saving,
            }),
          button(h, {
            label: "Discard draft",
            onClick: M.ConfirmDiscard({ key }),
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
      M.EditTicket({ draft: { ...d, fields: { ...f, ...patch } } });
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
              h,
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
            M.Save({ draftKey: key, change: { kind: "report", fields: f } }),
            !f.title.trim() && !f.description.trim(),
          ),
        ),
      ],
    });
  }
  const one = sidebar?.incident;
  const patch = d.patch;
  const set = (p: typeof patch) => {
    const next = { ...p };
    if (one) {
      if (next.status === one.status) delete next.status;
      if (next.owner === one.owner) delete next.owner;
      if (next.severity === one.severity) delete next.severity;
      if (next.resolution === one.resolution) delete next.resolution;
    }
    return M.EditTicket({ draft: { ...d, patch: next } });
  };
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
  const note = input(
    "Activity note",
    d.note,
    (note) => {
      const draft = { ...d, note };
      if (!note.trim()) delete draft.includedSummary;
      return M.EditTicket({ draft });
    },
    "Optional findings or next steps",
    true,
  );
  const form = h.div.class("iw-form").children(
    !one && h.h2.children("Triage selected"),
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
        one && severityBars(h, severity ?? one.severity),
      ),
      menuField(
        h,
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
        patch.resolution ?? (one ? (one.resolution ?? "Unspecified") : "*"),
        [
          ...(one ? [] : [["*", "Keep existing or mark unspecified"] as const]),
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
            draft: {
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
    one
      ? h.details
          .class("iw-add-note")
          .attr("open", changed ? "" : undefined)
          .children(h.summary.children("Activity note"), note)
      : note,
    !changed && one && claim(h, m, one),
    owner?.endsWith("Agent") &&
      h.p
        .class("wb-caption")
        .children(
          "Assignment adds the incident to the agent’s queue. An external worker must pick it up.",
        ),
    !one &&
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
  );
  const save = actions(
    "Save changes",
    M.Save({
      draftKey: key,
      change: { kind: "triage", ids: d.ids, patch, note: d.note },
    }),
    !changed,
  );
  if (sidebar && one) {
    const here = m.path === "telemetry" && m.filters.incident === one.id;
    return h.aside
      .id("incident-details")
      .class("wb-card iw-details")
      .attr("aria-label", "Incident details")
      .attr("tabindex", m.path === "inbox" ? "-1" : undefined)
      .children(
        h.div.class("iw-details-nav").children(
          h.span.class("iw-id").children(one.id),
          changed && h.span.class("iw-draft").children("Draft"),
          h.div.class("iw-spacer"),
          ...sidebar.navigation,
          button(h, {
            label: icon(h, "x"),
            variant: "ghost",
            size: "icon",
            onClick: close,
          }).attrs({
            "aria-label": "Close incident details",
            title: "Close incident details",
          }),
        ),
        h.div
          .class("iw-details-body")
          .key(one.id)
          .children(
            h.div.class("iw-details-heading").children(
              h.h2.children(one.title),
              !here &&
                h.a
                  .class("wb-btn wb-btn-outline wb-btn-small")
                  .attr(
                    "href",
                    incidentLink(
                      one.id,
                      m.path === "inbox" ? m.filters : undefined,
                    ),
                  )
                  .children(icon(h, "activity"), "Investigate"),
            ),
            h.time
              .class("iw-meta")
              .children(
                (one.detection ? "Detected " : "Reported ") + date(one.created),
              ),
            draftNotice,
            form,
            evidence(h, one, m),
            relatedLinks(
              h,
              one,
              m.snapshot.workspace.incidents,
              m.path === "inbox" ? m.filters : undefined,
              "sidebar",
            ),
            !(here && m.filters.lens === "activity") &&
              activity(h, m, one, "sidebar"),
          ),
        error,
        changed && h.footer.class("iw-details-save").children(save),
      );
  }
  return dialog(h, {
    id: "triage",
    className: "wb-dialog-panel iw-dialog iw-detail",
    onClose: close,
    children: (title) => [
      dialogHeader(h, {
        title: title.children("Triage " + d.ids.length + " incidents"),
        onClose: close,
      }),
      h.div.class("iw-review").children(
        h.section.class("iw-inspect iw-batch").children(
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
        form,
      ),
      draftNotice,
      error,
      save,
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
function evidence(h: H<Msg>, i: Incident, m: Model) {
  const links = (text: string) => linkedText(h, text, !m.saving);
  const { workspace } = m.snapshot;
  const source = i.detection;
  const rules =
    source && i.ruleId
      ? (versions(workspace, i.ruleId).find(
          (v) => v.number === source.familyVersion,
        )?.rules ?? [])
      : workspace.rules;
  const path = i.ruleId ? lineage(rules, i.ruleId) : [];
  return h.section.class("iw-evidence").children(
    h.dl.children(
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

                    .attr("title", source ? "Open the current rule" : undefined)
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
        h.div.children(h.dt.children(label), h.dd.children(value || "Unknown")),
      ),
    ),
    i.description && h.h3.children(i.ruleId ? "Triggering evidence" : "Report"),
    i.openingMetric && reading(h, i.openingMetric),
    i.description &&
      (i.openingMetric
        ? h.details.children(
            h.summary.children("Recorded evidence"),
            h.p.children(links(i.description)),
          )
        : h.p.children(links(i.description))),
  );
}
