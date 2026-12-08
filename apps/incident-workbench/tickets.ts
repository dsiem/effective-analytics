import type { H } from "@dsiem/workbench-ui";
import {
  button,
  dialog,
  dialogHeader,
} from "@dsiem/workbench-ui/workspace-frame";
import {
  owners,
  severities,
  statuses,
  resolutions,
  lineage,
  type Incident,
} from "./domain";
import { incidentLink, M, type Model, type Msg, type Modal } from "./model";
import { date, field, options, select, severityBadge } from "./ui";

const close = M.Open({ modal: null });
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
const ownerOptions = [["", "Unassigned"], ...options(owners)] as const;
const keep = ["*", "Keep current"] as const;
export function ticketDialog(
  h: H<Msg>,
  m: Model,
  d: Exclude<Modal, { kind: "editor" }>,
) {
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
            .attr(
              "rows",
              label === "Handoff note" && value.includes("\n") ? "10" : "4",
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
  const error =
    m.error && h.p.class("iw-error").attr("role", "alert").children(m.error);
  const actions = (label: string, save: Msg, disabled = false) =>
    h.div.class("iw-actions").children(
      button(h, { label: "Cancel", onClick: close, disabled: m.saving }),
      button(h, {
        label,
        variant: "primary",
        onClick: save,
        disabled: disabled || m.saving,
      }),
    );
  if (d.kind === "report") {
    const f = d.fields;
    const set = (patch: Partial<typeof f>) =>
      M.Open({ modal: { ...d, fields: { ...f, ...patch } } });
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
            field(
              h,
              "Severity",
              select(h, "Severity", f.severity, options(severities), (v) =>
                set({ severity: severities.find((s) => s === v) ?? "Unrated" }),
              ),
            ),
            field(
              h,
              "Assignee",
              select(h, "Assignee", f.owner, ownerOptions, (v) =>
                set({ owner: v }),
              ),
            ),
          ),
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
  const set = (p: typeof patch) => M.Open({ modal: { ...d, patch: p } });
  const { status, severity, owner } = patch;
  const changed = Object.keys(patch).length > 0 || !!d.note.trim();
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
      h.div.class("iw-form").children(
        one && evidence(h, one, m, !changed && !m.saving),
        one &&
          !(m.path === "telemetry" && m.filters.incident === one.id) &&
          !changed &&
          !m.saving &&
          h.a
            .class("wb-btn wb-btn-outline wb-btn-default")
            .attr(
              "href",
              incidentLink(one.id, m.path === "inbox" ? m.filters : undefined),
            )
            .on("click", close)
            .children("Investigate telemetry"),
        h.div.class("iw-pair iw-three").children(
          field(
            h,
            "Status",
            select(
              h,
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
          ),
          field(
            h,
            "Severity",
            select(
              h,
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
          ),
          field(
            h,
            "Assignee",
            select(
              h,
              "Assignee",
              owner ?? one?.owner ?? "*",
              [...(one ? [] : [keep]), ...ownerOptions],
              (v) => {
                const rest = { ...patch };
                delete rest.owner;
                return set(v === "*" ? rest : { ...rest, owner: v });
              },
            ),
          ),
        ),
        (status ?? one?.status) === "Resolved" &&
          field(
            h,
            "Resolution",
            select(
              h,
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
          ),
        input(
          "Handoff note",
          d.note,
          (note) => M.Open({ modal: { ...d, note } }),
          "Record findings or next steps for the assignee",
          true,
        ),
        error,
        actions(
          "Save changes",
          M.Save({
            change: { kind: "triage", ids: d.ids, patch, note: d.note },
          }),
          !changed,
        ),
        one &&
          h.section.class("iw-history").children(
            h.h2.children("Activity"),
            one.history.map((item) =>
              h.div.children(
                h.time.children(date(item.at)),
                h.p.children(
                  item.text
                    .split("\n")
                    .map((line, index) =>
                      h.span.children(
                        index > 0 ? "\n" : "",
                        line.startsWith("#telemetry?") && !changed && !m.saving
                          ? h.a
                              .attr("href", line)
                              .on("click", close)
                              .children("Reopen telemetry window")
                          : line,
                      ),
                    ),
                ),
              ),
            ),
          ),
      ),
    ],
  });
}
function evidence(h: H<Msg>, i: Incident, m: Model, canNavigate: boolean) {
  const path = i.ruleId ? lineage(m.snapshot.workspace.rules, i.ruleId) : [];
  return h.section.class("iw-evidence").children(
    h.div
      .class("iw-line")
      .children(severityBadge(h, i.severity), h.time.children(date(i.created))),
    h.h2.children(i.title),
    i.description &&
      h.p.children(
        i.description
          .split("\n")
          .map((line, index) =>
            h.span.children(
              index ? "\n" : "",
              canNavigate && line.startsWith("#telemetry?")
                ? h.a
                    .attr("href", line)
                    .on("click", close)
                    .children("Reopen telemetry window")
                : line,
            ),
          ),
      ),
    h.dl.children(
      [
        ["Device", i.device],
        ["Software version", i.version],
      ].map(([label, value]) =>
        h.div.children(h.dt.children(label), h.dd.children(value || "Unknown")),
      ),
      h.div.children(
        h.dt.children("Source"),
        h.dd.children(
          path.length
            ? path.map((rule, index) =>
                h.span.children(
                  index > 0 && " › ",
                  canNavigate
                    ? h.a.attr("href", "#rule/" + rule.id).children(rule.name)
                    : rule.name,
                ),
              )
            : "Human report",
        ),
      ),
    ),
  );
}
