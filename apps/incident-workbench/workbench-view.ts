import type { Html } from "effect/ui/html";
import { icon } from "@dsiem/ui-controls";
import { workspaceFrame, button } from "@dsiem/workbench-ui/workspace-frame";
import {
  ruleLocation,
  familyNumber,
  withCandidate,
  currentRun,
  ruleLink,
} from "./rule-workspace";
import { referenceResults } from "./rule-check-view";
import { rules, rulePage } from "./rule-pages";
import { incidentReport } from "./incident-report";
import { reportingDays } from "./reporting";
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
import { mentionInbox } from "./mentions";
import { isFleetExplorer, M, type Model, type Msg } from "./model";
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
  const days = reportingDays(m.filters.days);
  const studying = page === "telemetry" && !isFleetExplorer(m.filters);
  const observations = page === "observations";
  const returnTo =
    observations && m.filters.returnTo !== undefined
      ? new URLSearchParams(m.filters.returnTo)
      : undefined;
  const incidentId = returnTo ? returnTo.get("incident") : m.filters.incident;
  const incident = incidentId
    ? w.incidents.find((i) => i.id === incidentId)
    : undefined;
  const active =
    studying && incident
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
  const existingRule = w.rules.find((r) => r.id === location.id);

  function breadcrumb(current: string) {
    if (studying || observations) {
      const inboxQuery = returnTo ? returnTo.get("inbox") : m.filters.inbox;
      const parent = incident
        ? {
            label: "Inbox",
            href:
              typeof inboxQuery === "string"
                ? "#inbox?" + new URLSearchParams(inboxQuery)
                : "#inbox",
          }
        : { label: "Fleet explorer", href: "#telemetry" };
      const label = incident?.id ?? "Investigation";
      if (!observations)
        return {
          current: incidentId && !incident ? "Incident unavailable" : label,
          breadcrumbParents: [parent],
        };
      return {
        current: "Submitted observations",
        breadcrumbParents: [
          parent,
          {
            label,
            href:
              "#telemetry?" +
              (returnTo ??
                new URLSearchParams({ incident: incident?.id ?? "" })),
          },
        ],
      };
    }
    if (page !== "rule" && !location.editing) return { current };

    const parents = [{ label: "Detection rules", href: ruleLink(m.filters) }];
    if (!location.editing || (location.id && !existingRule))
      return {
        current: existingRule?.name ?? "Rule unavailable",
        breadcrumbParents: parents,
      };

    const rule = existingRule ?? w.rules.find((r) => r.id === location.parent);
    if (rule)
      parents.push({
        label: rule.name,
        href: ruleLink(m.filters, { id: rule.id }),
      });
    return {
      current: existingRule ? "Edit" : rule ? "New subrule" : "New rule",
      breadcrumbParents: parents,
    };
  }

  function author() {
    const run = currentRun(m);
    const { id, parent, key } = location;
    if (id && !existingRule) return h.p.children("Rule unavailable.");
    const saved = m.ruleEdits[key];
    const draft = saved?.draft ?? newRule(existingRule, parent);
    const family = id || draft.parentId || "";
    return ruleEditor(h, draft, w, {
      saving: m.saving,
      stale: !!saved && saved.version !== familyNumber(w, family),
      change: (draft) => M.EditDefinition({ draft }),
      close: M.CancelDefinition(),
      save: (change) => M.Save({ change }),
      preview: (rule) => M.PreviewDefinition({ rule }),
      checking: run?.outcome === null,
      results: referenceResults(
        h,
        withCandidate(w, run?.candidate),
        run,
        m.filters,
      ),
    });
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
        return location.editing
          ? author()
          : h.div.class("ir-report").children(rules(h, m));
      case "rule":
        return location.editing ? author() : rulePage(h, m, location.id);
      case "dashboard":
        return h.div.class("ir-report").children(incidentReport(h, m));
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
    ...breadcrumb(nav.current),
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
      h.div
        .class("iw-workspace", !!detail && "iw-docked")
        .children(
          h.div.class("iw-main").children(content()),
          detail && incidentDetails(h, m, detail),
        ),
    ],
    overlays: [
      h.div.class("iw-snackbar", m.notice && "iw-snackbar-visible").children(
        h.span.attr("role", "status").children(m.notice?.text ?? ""),
        m.notice?.evidence &&
          button(h, {
            label: "Review evidence",
            size: "small",
            onClick: M.Study({
              filters: { ...m.filters, lens: "evidence" },
              replace: false,
              destination: "panel",
            }),
          }),
        m.notice?.ids.map((id) =>
          button(h, {
            label:
              "Open " +
              id +
              " · " +
              (w.incidents.find((i) => i.id === id)?.title ?? ""),
            size: "small",
            onClick: openTickets([id]),
          }),
        ),
        m.notice &&
          button(h, {
            label: icon(h, "x"),
            size: "icon",
            variant: "ghost",
            onClick: M.Dismiss(),
          }).attr("aria-label", "Dismiss notification"),
      ),
      ...overlays(),
    ],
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
