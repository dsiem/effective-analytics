import type { H } from "@dsiem/workbench-ui";
import {
  button,
  dialog,
  dialogHeader,
  type FrameLink,
} from "@dsiem/workbench-ui/workspace-frame";
import { icon } from "@dsiem/ui-controls";
import { responders, type Incident } from "./domain";
import { M, type Model, type Msg, type Filters } from "./model";
import { field } from "./ui";

export const responderKey = "incident-workbench.responder";
export function readResponder() {
  try {
    const name = localStorage.getItem(responderKey);
    return responders.find((r) => r === name) ?? responders[0];
  } catch {
    return responders[0];
  }
}

export function responderPicker(h: H<Msg>, m: Model) {
  return h.label.class("iw-responder").children(
    h.span.class("wb-sidebar-label", "wb-caption").children("Demo responder"),
    h.span
      .class("iw-initials")
      .attr("aria-hidden", "true")
      .children(
        m.responder
          .split(" ")
          .map((w) => w[0])
          .join(""),
      ),
    h.select
      .class("wb-input")
      .attr("aria-label", "Demo responder")
      .attr("title", "Demo responder · " + m.responder)
      .value(m.responder)
      .on("change", (e) =>
        M.ChooseResponder({
          name: responders.find((r) => r === e.value) ?? m.responder,
        }),
      )
      .children(responders.map((r) => h.option.attr("value", r).children(r))),
  );
}

const href = (page: string, filters: Filters) => {
  const query = new URLSearchParams(filters);
  query.sort();
  return "#" + page + "?" + query;
};
export function navigation(h: H<Msg>, m: Model, active: string, days: number) {
  const w = m.snapshot.workspace;
  const open = w.incidents.filter((i) => i.status !== "Resolved");
  const inbox =
    m.path === "telemetry"
      ? Object.fromEntries(new URLSearchParams(m.filters.inbox))
      : m.filters;
  const views = (w.views ?? []).filter(
    (v) => !v.responder || v.responder === m.responder,
  );
  const here = href(m.path, m.filters);
  const pinned = views.find(
    (v) => v.responder === m.responder && href(v.page, v.filters) === here,
  );
  const selectedView =
    pinned ??
    views.find((v) => href(v.page, v.filters) === here) ??
    (active === "inbox" &&
    m.path === "telemetry" &&
    m.filters.inbox !== undefined
      ? views.find(
          (v) =>
            v.page === "inbox" &&
            href("inbox", v.filters) === href("inbox", inbox),
        )
      : undefined);
  const queue = (
    id: string,
    label: string,
    icon: FrameLink["icon"],
    filters: Filters,
    match: (i: Incident) => boolean,
  ) => ({
    id,
    label,
    icon,
    nested: true,
    count: open.filter(match).length,
    href: href("inbox", { queue: id, status: "Open", ...filters }),
    matches: Object.entries(filters).every(([k, v]) => inbox[k] === v),
  });
  const queues = [
    queue(
      "mine",
      "Assigned to me",
      "check",
      { owner: m.responder },
      (i) => i.owner === m.responder,
    ),
    queue("unassigned", "Unassigned", "users", { owner: "" }, (i) => !i.owner),
    queue(
      "critical",
      "Critical",
      "arrow-up",
      { severity: "Critical" },
      (i) => i.severity === "Critical",
    ),
    queue(
      "manual",
      "Human reports",
      "message-square",
      { rule: "manual" },
      (i) => !i.ruleId,
    ),
  ];
  const selectedQueue =
    active === "inbox" && inbox.status === "Open" && !selectedView
      ? (queues.find((q) => q.matches && q.id === inbox.queue) ??
        queues.find((q) => q.matches))
      : undefined;
  const period = days === 7 ? "?days=7" : "";
  const links: FrameLink[] = [
    {
      section: "Operations",
      id: "inbox",
      label: "Inbox",
      icon: "table-2",
      href: "#inbox",
      current: active === "inbox" && !selectedQueue && !selectedView,
    },
    ...queues.map((q) => ({ ...q, current: q === selectedQueue })),
    {
      id: "telemetry",
      label: "Fleet explorer",
      icon: "search",
      href: "#telemetry",
      current: active === "telemetry" && !selectedView,
    },
    {
      id: "dashboard",
      label: "Reports",
      icon: "layout-dashboard",
      href: "#dashboard" + period,
      current: active === "dashboard",
    },
    {
      section: "Configuration",
      id: "rules",
      label: "Detection rules",
      icon: "layers",
      href: "#rules" + period,
      current: active === "rules",
    },
    ...views.map((v, index): FrameLink => ({
      ...(index === 0 ? { section: "Pinned views" } : {}),
      id: "view-" + v.id,
      label: v.name,
      icon: "pin",
      href: href(v.page, v.filters),
      current: v === selectedView,
    })),
  ];
  const page = m.path === "inbox" || m.path === "telemetry" ? m.path : null;
  const close = M.NameView({ name: null });
  const name = m.pinName?.trim() ?? "";
  const action =
    page &&
    button(h, {
      label: h.span
        .class("iw-line")
        .children(
          icon(h, pinned ? "pin-off" : "pin"),
          pinned ? "Unpin view" : "Pin view",
        ),
      disabled: m.saving,
      onClick: pinned
        ? M.Save({ change: { kind: "removeView", id: pinned.id } })
        : M.NameView({ name: "" }),
    });
  const editor =
    page &&
    m.pinName !== null &&
    dialog(h, {
      id: "pin-view",
      className: "wb-dialog-panel iw-dialog iw-pin-dialog",
      onClose: close,
      children: (title) => [
        dialogHeader(h, {
          title: title.children("Pin current view"),
          onClose: close,
          description:
            "Save these filters in " +
            m.responder +
            "’s sidebar. The view reopens with current workspace data.",
        }),
        h.div.class("iw-form").children(
          field(
            h,
            "View name",
            h.input
              .class("wb-input")
              .attr("maxlength", "64")
              .value(m.pinName ?? "")
              .on("input", (e) => M.NameView({ name: e.value })),
          ),
          m.error &&
            h.p.class("iw-error").attr("role", "alert").children(m.error),
          h.div.class("iw-actions").children(
            button(h, {
              label: "Cancel",
              onClick: close,
              disabled: m.saving,
            }),
            button(h, {
              label: "Pin to sidebar",
              variant: "primary",
              disabled: !name || m.saving,
              onClick: M.Save({
                change: {
                  kind: "saveView",
                  view: {
                    page,
                    name,
                    filters: m.filters,
                    responder: m.responder,
                  },
                },
              }),
            }),
          ),
        ),
      ],
    });
  const context = selectedView?.name ?? selectedQueue?.label;
  const current =
    m.path === "telemetry" && active === "inbox"
      ? (context ? context + " / " : "") + "Incident workspace"
      : (context ?? links.find((l) => l.current)?.label ?? "Inbox");
  return { links, current, action, editor };
}
