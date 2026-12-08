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
  button,
} from "@dsiem/workbench-ui/workspace-frame";
import * as Layout from "@dsiem/workbench-ui/frame-layout";
import * as Theme from "@dsiem/workbench-ui/frame-theme";
import { analytics } from "./analytics";
import { investigation } from "./investigation";
import { context, investigationSubscriptions } from "./investigation-source";
import { inbox } from "./inbox";
import { editor, newRule, newObservation } from "./rule-editor";
import { ticketDialog, openTickets } from "./tickets";
import { affected, Change, Snapshot } from "./changes";
import { Filters, M, Model, route, type Msg } from "./model";
import { read, write } from "./storage";
import "./style.css";

const themeStorageKey = "incident-workbench.theme";
const layout = (message: Layout.Message) => M.Layout({ message });
const theme = (message: Theme.Message) => M.Theme({ message });
const links = [
  { id: "inbox", label: "Incident inbox", icon: "table-2" },
  { id: "telemetry", label: "Telemetry", icon: "search" },
  { id: "dashboard", label: "Dashboard", icon: "layout-dashboard" },
  { id: "rules", label: "Rules", icon: "layers" },
] as const;
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "Could not save changes.";
class RememberFilters extends Command.Service<RememberFilters>()(
  "RememberFilters",
  {
    args: { path: S.String, filters: Filters, push: S.optionalKey(S.Boolean) },
  },
) {}
const remember = RememberFilters.toLayer(
  Effect.succeed(({ path, filters, push }) =>
    Effect.sync(() => {
      const hash = "#" + path + "?" + new URLSearchParams(filters);
      if (push) history.pushState(null, "", hash);
      else history.replaceState(null, "", hash);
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
    : m.path === "telemetry" || m.path === "rules" || m.path === "dashboard"
      ? m.path
      : "inbox";
  const active = page === "rule" ? "rules" : page;
  const close = M.Open({ modal: null });
  const edit = (draft: ReturnType<typeof newRule>) =>
    M.Open({ modal: { kind: "editor", draft } });
  const modal = m.modal;

  return workspaceFrame(h, {
    brand: {
      name: "Incidents",
      description: "Fleet workbench",
      href: "#inbox",
      icon: "activity",
    },
    links: links.map((link) => ({
      ...link,
      href: "#" + link.id,
      current: link.id === active,
    })),
    current:
      links.find((link) => link.id === active)?.label ?? "Incident inbox",
    layout: m.layout,
    onLayout: layout,
    theme: m.theme,
    onTheme: theme,
    footer: [
      h.p
        .class("wb-sidebar-label iw-local")
        .children(
          import.meta.env.DEV
            ? "Local API · Sample fleet"
            : "Browser storage · Sample fleet",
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
        : page === "telemetry"
          ? investigation(h, m, edit(newObservation()))
          : analytics(h, w, page, m.path.slice(5), m.days, m.now, {
              child: (id) => edit(newRule(undefined, id)),
              period: (days) => M.Period({ days }),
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
        days: 30,
        investigation: null,
        visibleEvents: 40,
        attempt: 0,
        selected: [],
        layout: Layout.restore(Layout.init(), prefs),
        theme: restored.model,
        modal: null,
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
            visibleEvents: 40,
            selected: [],
            modal: null,
            notice: null,
            error: "",
            layout: Layout.closeNavigation(m.layout),
          });
        case "Period":
          return $.evolve({ days: msg.days });
        case "Investigated":
          return m.path === "telemetry" && msg.answer.key === context(m).key
            ? $.evolve({ investigation: msg.answer })
            : m;
        case "MoreEvents":
          return $.evolve({ visibleEvents: m.visibleEvents + 40 });
        case "Retry":
          return $.evolve({ attempt: m.attempt + 1 });
        case "Filter":
          return $.evolve({
            filters: msg.filters,
            selected: msg.keepSelection ? m.selected : [],
            visibleEvents: msg.keepSelection ? m.visibleEvents : 40,
          }).run(
            RememberFilters.make({
              path: m.path,
              filters: msg.filters,
              push:
                m.path === "telemetry" &&
                m.filters.search === msg.filters.search,
            }),
          );
        case "Select":
          return $.evolve({ selected: msg.ids });
        case "Open":
          return m.saving ? m : $.evolve({ modal: msg.modal, error: "" });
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
            selected: msg.latest ? [] : m.selected,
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
            ...(showAll ? { filters: {} } : {}),
          });
          return showAll
            ? step.run(RememberFilters.make({ path: "inbox", filters: {} }))
            : step;
        }
      }
    },
    subscriptions: ({ model }) => [
      ...investigationSubscriptions(model),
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
  .pipe(Component.provide(Layer.mergeAll(frameCommands, saves, remember)));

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
