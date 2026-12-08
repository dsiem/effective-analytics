import "@dsiem/workbench-ui/styles.css";
import { Effect, Layer, Schema as S, Stream } from "effect";
import { Command, Component, Subscription } from "effect/ui";
import { BrowserHost, Html } from "effect/ui/html";
import {
  FrameBrowser,
  frameCommands,
  frameSubscriptions,
  readFramePreferences,
  workspaceFrame,
  icon,
  button,
} from "@dsiem/workbench-ui/workspace-frame";
import * as Layout from "@dsiem/workbench-ui/frame-layout";
import * as Theme from "@dsiem/workbench-ui/frame-theme";
import { analytics } from "./analytics";
import { inbox } from "./inbox";
import { editor, newRule, newObservation } from "./rule-editor";
import { ticketDialog, openTickets, newReport } from "./tickets";
import { affected, Change, Snapshot } from "./changes";
import { Filters, M, Model, route, type Msg } from "./model";
import { read, write } from "./storage";
import "./style.css";

const themeStorageKey = "incident-workbench.theme";
const layout = (message: Layout.Message) => M.Layout({ message });
const theme = (message: Theme.Message) => M.Theme({ message });
const links = [
  { id: "inbox", label: "Incident inbox", icon: "table-2" },
  { id: "dashboard", label: "Dashboard", icon: "layout-dashboard" },
  { id: "rules", label: "Rules", icon: "layers" },
] as const;
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "Could not save changes.";
class RememberFilters extends Command.Service<RememberFilters>()(
  "RememberFilters",
  { args: { path: S.String, filters: Filters } },
) {}
const remember = RememberFilters.toLayer(
  Effect.succeed(({ path, filters }) =>
    Effect.sync(() => {
      history.replaceState(
        null,
        "",
        "#" + path + "?" + new URLSearchParams(filters),
      );
    }),
  ),
);
class RevealRow extends Command.Service<RevealRow>()("RevealRow", {
  args: { id: S.String },
}) {}
const revealRow = RevealRow.toLayer(
  Effect.succeed(({ id }) =>
    Effect.sync(() => {
      document
        .getElementById("row-" + id)
        ?.scrollIntoView({ block: "nearest" });
    }),
  ),
);
class Save extends Command.Service<Save>()("Save", {
  args: { revision: S.Int, change: Change },
  success: S.Union([M.cases.Saved, M.cases.Failed]),
}) {}
const saves = Save.toLayer(
  Effect.succeed(({ revision, change }) =>
    Effect.tryPromise(() => write(revision, change)).pipe(
      Effect.matchEffect({
        onSuccess: (snapshot) => Effect.succeed(M.Saved({ snapshot, change })),
        onFailure: (e) =>
          Effect.tryPromise(read).pipe(
            Effect.match({
              onSuccess: (latest) =>
                M.Failed({ error: errorText(e.cause), latest }),
              onFailure: () =>
                M.Failed({ error: errorText(e.cause), latest: null }),
            }),
          ),
      }),
    ),
  ),
);
const refresh = Stream.tick("5 seconds").pipe(
  Stream.mapEffect(() =>
    Effect.tryPromise(read).pipe(
      Effect.match({
        onSuccess: (snapshot) => M.Refresh({ snapshot, now: Date.now() }),
        onFailure: () => M.Offline(),
      }),
    ),
  ),
);
function view(h: Html.H<Msg>, m: Model) {
  const w = m.snapshot.workspace;
  const page = m.path.startsWith("rule/")
    ? "rule"
    : m.path === "rules" || m.path === "dashboard"
      ? m.path
      : "inbox";
  const days = m.filters.days === "7" ? 7 : 30;
  const active = page === "rule" ? "rules" : page;
  const close = M.Open({ modal: null });
  const edit = (draft: ReturnType<typeof newRule>) =>
    M.Open({ modal: { kind: "editor", draft } });
  const modal = m.modal;

  const open = w.incidents.filter((i) => i.status !== "Resolved");
  const queues = [
    [
      "Critical",
      "severity=Critical",
      open.filter((i) => i.severity === "Critical").length,
      "arrow-up",
    ],
    ["Unassigned", "owner=", open.filter((i) => !i.owner).length, "users"],
    [
      "Human reports",
      "rule=manual",
      open.filter((i) => !i.ruleId).length,
      "message-square",
    ],
  ] as const;
  return workspaceFrame(h, {
    brand: {
      name: "Incidents",
      description: "",
      href: "#inbox",
      icon: "activity",
    },
    links: links.map((link) => ({
      ...link,
      href:
        "#" + link.id + (link.id !== "inbox" && days === 7 ? "?days=7" : ""),
      current: link.id === active,
    })),
    current:
      links.find((link) => link.id === active)?.label ?? "Incident inbox",
    layout: m.layout,
    onLayout: layout,
    theme: m.theme,
    onTheme: theme,
    controls: [
      h.div.class("wb-sidebar-group", "iw-queues").children(
        h.p.class("wb-sidebar-section-label").children("Open queues"),
        queues.map(([label, query, count, symbol]) =>
          h.a
            .class("wb-nav-link")
            .attr("href", "#inbox?status=Open&" + query)
            .children(icon(h, symbol), label, h.span.children(String(count))),
        ),
      ),
    ],
    headerActions: [
      page === "inbox" &&
        button(h, {
          label: h.span
            .class("iw-line")
            .children(icon(h, "plus"), "Report incident"),
          variant: "primary",
          onClick: newReport,
        }),
    ],
    footer: [
      h.div
        .class("wb-sidebar-label iw-local")
        .children(
          h.strong.children("Sample fleet"),
          h.span.children(
            import.meta.env.DEV ? "Local API" : "Browser storage",
          ),
          h.span
            .attr("title", "Checks for changes every 5 seconds")
            .children(m.offline ? "Offline" : "Auto-refresh on"),
        ),
    ],
    content: [
      m.offline &&
        h.p
          .class("iw-error")
          .attr("role", "alert")
          .children(
            "Could not refresh the workspace. Showing the last saved data.",
          ),
      !modal &&
        m.error &&
        h.p.class("iw-error").attr("role", "alert").children(m.error),
      m.notice &&
        h.div
          .class("iw-notice")
          .attr("role", "status")
          .children(
            m.notice.text,
            m.notice.ids.map((id) =>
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
            button(h, {
              label: "Dismiss",
              variant: "ghost",
              size: "small",
              onClick: M.Dismiss(),
            }),
          ),
      page === "inbox"
        ? inbox(h, m)
        : analytics(h, w, page, m.path.slice(5), days, m.now, {
            child: (id) => edit(newRule(undefined, id)),
            period: (days) =>
              M.Filter({ filters: { ...m.filters, days: String(days) } }),
            query: m.filters.q ?? "",
            search: (q) => M.Filter({ filters: { ...m.filters, q } }),
            edit: (id) => edit(newRule(w.rules.find((r) => r.id === id))),
            observe: edit(newObservation()),
            toggle: (id) => {
              const rule = w.rules.find((r) => r.id === id);
              return rule
                ? M.Save({
                    change: {
                      kind: "rule",
                      rule: { ...rule, enabled: !rule.enabled },
                    },
                  })
                : close;
            },
          }),
    ],
    overlays: modal
      ? [
          modal.kind === "editor"
            ? editor(h, modal.draft, w, {
                change: edit,
                close,
                now: m.now,
                saving: m.saving,
                error: m.error,
                save: (rule) => M.Save({ change: { kind: "rule", rule } }),
                submit: (observation) =>
                  M.Save({ change: { kind: "observe", observation } }),
              })
            : ticketDialog(h, m, modal),
        ]
      : [],
  });
}
const App = Html.component({
  name: "IncidentWorkbench",
  restore: false,
  props: S.Struct({ snapshot: Snapshot }),
  model: Model,
  message: M,
})
  .make({
    init: ($) => {
      const prefs = readFramePreferences(themeStorageKey);
      const restored = Theme.restore(Theme.init(), prefs.themePreference);
      return $.set({
        ...route(location.hash),
        snapshot: $.props.snapshot,
        now: Date.now(),
        selected: [],
        preview: null,
        split: true,
        filtering: false,
        layout: Layout.restore(Layout.init(), prefs),
        theme: restored.model,
        modal: null,
        confirmingDiscard: false,
        saving: false,
        error: "",
        notice: null,
        offline: false,
      }).run(...(restored.commands ?? []));
    },
    update: ($, msg) => {
      const m = $.model;
      switch (msg._tag) {
        case "Layout": {
          const next = Layout.update(m.layout, msg.message);
          return $.evolve({ layout: next.model }).run(...(next.commands ?? []));
        }
        case "Theme": {
          const next = Theme.update(m.theme, msg.message);
          return $.evolve({ theme: next.model }).run(...(next.commands ?? []));
        }
        case "Navigate":
          return $.evolve({
            ...route(msg.hash),
            confirmingDiscard: false,
            preview: null,
            filtering: false,
            selected: [],
            modal: null,
            notice: null,
            error: "",
            layout: Layout.closeNavigation(m.layout),
          });
        case "Filter":
          return $.evolve({ filters: msg.filters, selected: [] }).run(
            RememberFilters.make({ path: m.path, filters: msg.filters }),
          );
        case "Preview":
          return $.evolve({ preview: msg.id }).run(
            RevealRow.make({ id: msg.id }),
          );
        case "TogglePreview":
          return $.evolve({ split: !m.split });
        case "ToggleFilters":
          return $.evolve({ filtering: !m.filtering });
        case "Select":
          return $.evolve({ selected: msg.ids });
        case "ConfirmDiscard":
          return m.saving ? m : $.evolve({ confirmingDiscard: msg.show });
        case "Open":
          return m.saving
            ? m
            : $.evolve({
                modal: msg.modal,
                confirmingDiscard: false,
                error: "",
              });
        case "Dismiss":
          return $.evolve({ notice: null });
        case "Offline":
          return $.evolve({ offline: true });
        case "Refresh":
          return $.evolve({
            now: msg.now,
            offline: false,
            ...(!m.saving &&
            !m.modal &&
            msg.snapshot.revision > m.snapshot.revision
              ? { snapshot: msg.snapshot, selected: [] }
              : {}),
          });
        case "Save":
          return m.saving
            ? m
            : $.evolve({ saving: true, error: "" }).run(
                Save.make({
                  revision: m.snapshot.revision,
                  change: msg.change,
                }),
              );
        case "Failed":
          return $.evolve({
            saving: false,
            error: msg.error,
            snapshot: msg.latest ?? m.snapshot,
          });
        case "Saved": {
          const { snapshot, change } = msg;
          const ids =
            change.kind === "observe" || change.kind === "report"
              ? affected(m.snapshot.workspace, snapshot.workspace).map(
                  (i) => i.id,
                )
              : [];
          const text =
            change.kind === "rule"
              ? "Rule saved."
              : change.kind === "triage"
                ? "Updated " +
                  change.ids.length +
                  " incident" +
                  (change.ids.length === 1 ? "" : "s") +
                  "."
                : ids.length
                  ? change.kind === "report"
                    ? "Incident created."
                    : "Matching incidents updated."
                  : "Observation recorded. No incidents changed.";
          const showAll = change.kind === "report" && m.path === "inbox";
          const step = $.evolve({
            snapshot,
            now: Date.now(),
            notice: { text, ids },
            modal: null,
            saving: false,
            error: "",
            selected: [],
            ...(showAll ? { filters: {}, preview: ids[0] ?? null } : {}),
          });
          return showAll
            ? step.run(RememberFilters.make({ path: m.path, filters: {} }))
            : step;
        }
      }
    },
    subscriptions: () => [
      ...frameSubscriptions<Msg>(layout, theme),
      Subscription.make(
        "navigation",
        Stream.fromEventListener(window, "hashchange").pipe(
          Stream.tap(() => Effect.sync(() => window.scrollTo(0, 0))),
          Stream.map(() => M.Navigate({ hash: location.hash })),
        ),
      ),
      Subscription.make("refresh", refresh),
    ],
    view,
  })
  .pipe(
    Component.provide(
      Layer.mergeAll(frameCommands, saves, remember, revealRow),
    ),
  );

const root = document.getElementById("root");
if (!root) throw Error("Missing root");
read()
  .then((snapshot) => {
    BrowserHost.mount(App, { snapshot }, root).pipe(
      Layer.provide(FrameBrowser.layer({ themeStorageKey })),
      Layer.launch,
      Effect.runFork,
    );
  })
  .catch((error) => {
    root.textContent = "Could not open Incident Workbench. " + errorText(error);
  });
