import type { Html } from "effect/ui/html";
import { icon } from "@dsiem/ui-controls";
import { workspaceFrame, button } from "@dsiem/workbench-ui/workspace-frame";
import { pipelinePanel, currentFingerprint } from "./rule-pipeline";
import { reviewPanel } from "./rule-review";
import { ruleLocation, familyNumber, withCandidate } from "./rule-workspace";
import { referenceResults } from "./rule-check-view";
import { analytics } from "./analytics";
import { plane } from "./plane";
import { investigation } from "./investigation";
import { inbox } from "./inbox";
import { ruleEditor } from "./rule-editor";
import { observationEditor } from "./observation-editor";
import {
  newRule,
  newObservation,
  type ObservationDraft,
} from "./editor-drafts";
import {
  incidentDetails,
  ticketEditor,
  openTickets,
  newReport,
} from "./tickets";
import { ruleDiscussion } from "./discussion-view";
import { mentionInbox } from "./mentions";
import { checkRevision } from "./changes";
import { M, type Model, type Msg } from "./model";
import { navigation } from "./navigation";
import { layout, theme } from "./workbench-effects";

export function view(h: Html.H<Msg>, m: Model) {
  const w = m.snapshot.workspace;
  const page = m.path.startsWith("rule/")
    ? "rule"
    : m.path === "mentions" ||
        m.path === "observations" ||
        m.path === "telemetry" ||
        m.path === "rules" ||
        m.path === "dashboard"
      ? m.path
      : "inbox";
  const days = m.filters.days === "7" ? 7 : 30;
  const incident =
    page === "telemetry" && m.filters.incident
      ? w.incidents.find((i) => i.id === m.filters.incident)
      : undefined;
  const active = incident
    ? "inbox"
    : page === "observations"
      ? "telemetry"
      : page === "rule"
        ? "rules"
        : page;
  const close = M.Open({ modal: null });
  const edit = (modal: ObservationDraft) => M.Open({ modal });
  const modal = m.modal;
  const detail =
    page !== "inbox" && m.details
      ? w.incidents.find((i) => i.id === m.details?.id)
      : undefined;
  const location = ruleLocation(m);
  const run =
    m.referenceRun?.revision === checkRevision(m.snapshot)
      ? m.referenceRun
      : null;
  function author() {
    const { id, parent, key } = location;
    const existing = w.rules.find((r) => r.id === id);
    if (id && !existing) return h.p.children("Rule unavailable.");
    const saved = m.ruleEdits[key];
    const draft = saved?.draft ?? newRule(existing, parent);
    const family = id || draft.parentId || "";
    const back = id || parent;
    return h.div.children(
      h.a
        .class("ir-back ir-inline")
        .attr("href", (back ? "#rule/" + back : "#rules") + "?days=" + days)
        .children(icon(h, "chevron-left"), back ? "Back to rule" : "All rules"),
      ruleEditor(h, draft, w, {
        saving: m.saving,
        stale: !!saved && saved.version !== familyNumber(w, family),
        change: (draft) => M.EditDefinition({ draft }),
        close: M.CancelDefinition(),
        save: (change) => M.Save({ change }),
        preview: (rule) => M.PreviewDefinition({ rule }),
        checking: run?.outcome === null,
        results: referenceResults(h, withCandidate(w, run?.candidate), run),
      }),
    );
  }

  function content() {
    switch (page) {
      case "mentions":
        return mentionInbox(h, m);
      case "inbox":
        return inbox(h, m);
      case "telemetry":
        return plane(h, m, edit(newObservation()));
      case "observations":
        return investigation(h, m, edit(newObservation()));
      case "rules":
      case "rule":
      case "dashboard":
        if (location.editing) return author();
        return analytics(h, w, page, m.path.slice(5), days, m.now, {
          dismissResults: M.CloseChecks(),
          run: (id) => M.RunReferences({ id, baseline: null }),
          fingerprint: currentFingerprint(m),
          pipelinePanel: (id) => pipelinePanel(h, m, id),
          discussionPanel: (id) => ruleDiscussion(h, m, id),
          reviewPanel: (id) => reviewPanel(h, m, id),
          referenceRun: run,
          section: m.filters.view ?? "definition",
          scope: m.filters.scope ?? "all",
          filterScope: (scope) =>
            M.Filter({ filters: { ...m.filters, scope } }),
          period: (days) =>
            M.Filter({
              filters: { ...m.filters, days: String(days) },
            }),
          query: m.filters.q ?? "",
          search: (q) => M.Filter({ filters: { ...m.filters, q } }),
          observe: edit(newObservation()),
          toggle: (id) => M.Save({ change: { kind: "toggleRule", id } }),
        });
    }
  }
  const nav = navigation(h, m, active, days);
  return workspaceFrame(h, {
    brand: {
      name: "Incidents",
      description: "",
      href: "#dashboard",
      icon: "activity",
    },
    links: nav.links,
    current: nav.current,
    layout: m.layout,
    onLayout: layout,
    theme: m.theme,
    onTheme: theme,
    headerActions: [
      nav.action,
      page === "inbox" &&
        button(h, {
          label: h.span
            .class("iw-line")
            .children(icon(h, "plus"), "Report incident"),
          variant: "primary",
          onClick: newReport,
        }),
    ],
    workspaceProfile: {
      name: "Sample fleet",
      subtitle: import.meta.env.DEV ? "Local API" : "Browser storage",
      detail: m.offline
        ? "Offline. Showing the last saved data."
        : "Checks for changes every 5 seconds.",
    },
    content: [
      m.offline &&
        h.p
          .class("iw-error")
          .attr("role", "alert")
          .children(
            "Could not refresh the workspace. Showing the last saved data.",
          ),
      page !== "inbox" &&
        !detail &&
        !modal &&
        !nav.editor &&
        m.error &&
        h.p.class("iw-error").attr("role", "alert").children(m.error),
      m.notice &&
        h.div
          .class("iw-notice", m.notice.evidence && "iw-pin-notice")
          .attr("role", "status")
          .children(
            h.span.children(m.notice.text),
            m.notice.evidence &&
              button(h, {
                label: "Review evidence",
                onClick: M.Study({
                  filters: { ...m.filters, lens: "evidence" },
                  replace: false,
                  destination: "panel",
                }),
              }),
            m.notice.ids.map((id) =>
              button(h, {
                label:
                  "Open " +
                  id +
                  " · " +
                  (w.incidents.find((i) => i.id === id)?.title ?? ""),
                onClick: openTickets([id]),
              }),
            ),
            button(h, {
              label: "Dismiss",
              variant: "ghost",
              onClick: M.Dismiss(),
            }),
          ),
      h.div
        .class("iw-workspace", !!detail && "iw-docked")
        .children(
          h.div.class("iw-main").children(content()),
          detail && incidentDetails(h, m, detail),
        ),
    ],
    overlays: overlays(),
  });
  function overlays() {
    if (nav.editor) return [nav.editor];
    if (!modal) return [];
    if (modal.kind !== "observation") return [ticketEditor(h, m, modal)];
    return [
      observationEditor(h, modal, w, {
        change: edit,
        close,
        now: m.now,
        saving: m.saving,
        error: m.error,
        submit: (observation) =>
          M.Save({ change: { kind: "observe", observation } }),
      }),
    ];
  }
}
