import "@dsiem/workbench-ui/styles.css";
import { Effect, Layer } from "effect";
import { Component } from "effect/ui";
import { BrowserHost } from "effect/ui/html";
import {
  FrameBrowser,
  readFramePreferences,
} from "@dsiem/workbench-ui/workspace-frame";
import * as Layout from "@dsiem/workbench-ui/frame-layout";
import * as Theme from "@dsiem/workbench-ui/frame-theme";
import { Workbench } from "./workbench";
import { view } from "./workbench-view";
import {
  commands,
  subscriptions,
  RememberResponder,
  RememberFilters,
  FocusContext,
  RevealRow,
  reveal,
} from "./workbench-effects";
import { ruleUpdates } from "./rule-update";
import { draftUpdates } from "./draft-update";
import { saveUpdates } from "./save-update";
import { capture, study } from "./study";
import { check, checkKey } from "./hypotheses";
import { context } from "./investigation-source";
import { discussionDrafts } from "./discussion-navigation";
import { responders } from "./domain";
import { route, type Msg, type Model } from "./model";
import { read } from "./storage";
import { readDrafts } from "./drafts";
import { readResponder } from "./navigation";
import "./workspace.css";
import "./controls.css";
import "./inbox.css";
import "./incident-details.css";
import "./discussion.css";
import "./related.css";
import "./analytics.css";
import "./reports.css";
import "./rules.css";
import "./rule-editor.css";
import "./mentions.css";

const themeStorageKey = "incident-workbench.theme";

function changeStudy(
  $: Component.Step<Model, Msg, never>,
  msg: Extract<Msg, { _tag: "Study" | "Undo" }>,
) {
  const m = $.model;
  const undo = msg._tag === "Undo";
  const filters = undo ? m.back.at(-1) : msg.filters;
  if (!filters) return m;
  const replace = undo || msg.replace;

  return $.evolve({
    filters,
    scopeMenu: m.filters.lens === filters.lens ? m.scopeMenu : null,
    contextPanel:
      m.filters.incident === filters.incident ? m.contextPanel : null,
    back: undo
      ? m.back.slice(0, -1)
      : replace
        ? m.back
        : [...m.back.slice(-29), m.filters],
    notice: null,
    error: "",
  }).run(
    RememberFilters.make({
      path: "telemetry",
      filters,
      push: !replace,
      ...(!undo && msg.destination ? { destination: msg.destination } : {}),
    }),
  );
}

const App = Workbench.make({
  init: ($) => {
    const prefs = readFramePreferences(themeStorageKey);
    const restored = Theme.restore(Theme.init(), prefs.themePreference);
    const initial = route(location.hash);
    return $.set({
      ...initial,
      commentDrafts: discussionDrafts($.props.snapshot.workspace, {}, initial),
      responder: readResponder(),
      pinName: null,
      snapshot: $.props.snapshot,
      now: Date.now(),
      investigation: null,
      ruleEdits: {},
      releaseForm: null,
      checkerJson: "",
      fingerprint: null,
      reviewNote: "",
      referenceRun: null,
      openReviewCheck: null,
      back: [],
      checks: {},
      ...readDrafts(sessionStorage),
      scopeMenu: null,
      contextPanel: null,
      conclusionError: null,
      visibleEvents: 40,
      attempt: 0,
      selected: [],
      details: null,
      split: true,
      collapsedGroups: [],
      filtering: false,
      layout: Layout.restore(Layout.init(), prefs),
      theme: restored.model,
      modal: null,
      confirmingDiscard: null,
      saving: false,
      error: "",
      notice: null,
      offline: false,
    }).run(...(restored.commands ?? []), ...reveal(initial.filters));
  },
  update: {
    ...ruleUpdates,
    ...draftUpdates,
    ...saveUpdates,
    CommentDraft: ($, msg) => {
      const m = $.model;
      return $.evolve({
        commentDrafts: { ...m.commentDrafts, [msg.key]: msg.text },
      });
    },
    Responder: ($, msg) => {
      const m = $.model;
      const responder = responders.find((name) => name === msg.name);
      return responder && !m.saving
        ? $.evolve({ responder }).run(
            RememberResponder.make({ name: responder }),
          )
        : m;
    },
    NameView: ($, msg) => {
      const m = $.model;
      return m.saving ? m : $.evolve({ pinName: msg.name, error: "" });
    },
    SetGroupsCollapsed: ($, msg) => {
      const m = $.model;
      const collapsed = new Set(m.collapsedGroups);
      for (const group of msg.groups) {
        if (msg.collapsed) collapsed.add(group);
        else collapsed.delete(group);
      }
      return $.evolve({ collapsedGroups: [...collapsed] });
    },
    Layout: ($, msg) => {
      const m = $.model;
      const next = Layout.update(m.layout, msg.message);
      return $.evolve({ layout: next.model }).run(...(next.commands ?? []));
    },
    Theme: ($, msg) => {
      const m = $.model;
      const next = Theme.update(m.theme, msg.message);
      return $.evolve({ theme: next.model }).run(...(next.commands ?? []));
    },
    ShowScope: ($, msg) =>
      msg.open
        ? $.evolve({ scopeMenu: msg.menu })
        : $.model.scopeMenu === msg.menu
          ? $.evolve({ scopeMenu: null })
          : $.model,
    ShowContext: ($, msg) =>
      $.evolve({
        contextPanel: msg.panel,
        ...(msg.panel ? { details: null, scopeMenu: null } : {}),
      }).run(...(msg.focus ? [FocusContext.make({ id: msg.focus })] : [])),
    Navigate: ($, msg) => {
      const m = $.model;
      const target = route(msg.hash);
      const sameRule =
        target.path.startsWith("rule/") &&
        target.path === m.path &&
        target.filters.view !== "edit" &&
        m.filters.view !== "edit";
      return $.evolve({
        ...target,
        commentDrafts: discussionDrafts(
          m.snapshot.workspace,
          m.commentDrafts,
          target,
        ),
        openReviewCheck: null,
        pinName: null,
        releaseForm: null,
        checkerJson: "",
        reviewNote: sameRule ? m.reviewNote : "",
        referenceRun: sameRule ? m.referenceRun : null,
        scopeMenu: null,
        contextPanel: null,
        back: [],
        visibleEvents: 40,
        confirmingDiscard: null,
        details:
          target.path === "inbox" &&
          m.path === "telemetry" &&
          m.filters.incident
            ? { id: m.filters.incident }
            : null,
        filtering: false,
        selected: [],
        modal: null,
        notice: null,
        error: "",
        layout: Layout.closeNavigation(m.layout),
      }).run(...reveal(target.filters));
    },
    Study: changeStudy,
    Undo: changeStudy,
    RunCheck: ($, msg) => {
      const m = $.model;
      const filters = { ...m.filters };
      delete filters.pin;
      const s = study(m.snapshot.workspace, filters);
      const result = check(s, msg.id);
      const finding = capture(
        s,
        m.snapshot.revision,
        result.title,
        result.body,
      );
      return $.evolve({
        filters,
        checks: { ...m.checks, [checkKey(s, msg.id)]: finding },
      }).run(RememberFilters.make({ path: "telemetry", filters }));
    },
    Investigated: ($, msg) => {
      const m = $.model;
      return m.path === "observations" && msg.answer.key === context(m).key
        ? $.evolve({ investigation: msg.answer })
        : m;
    },
    MoreEvents: ($) => $.evolve({ visibleEvents: $.model.visibleEvents + 40 }),
    Retry: ($) => $.evolve({ attempt: $.model.attempt + 1 }),
    Filter: ($, msg) => {
      const m = $.model;
      return $.evolve({
        filters: msg.filters,
        selected: msg.keepSelection ? m.selected : [],
        visibleEvents: msg.keepSelection ? m.visibleEvents : 40,
      }).run(
        RememberFilters.make({
          path: m.path,
          filters: msg.filters,
          push:
            m.path === "observations" &&
            m.filters.search === msg.filters.search,
        }),
      );
    },
    ShowDetails: ($, msg) => {
      const m = $.model;
      return $.evolve({
        details: { id: msg.id },
        contextPanel: null,
        collapsedGroups: msg.expand
          ? m.collapsedGroups.filter((key) => key !== msg.expand)
          : m.collapsedGroups,
        split: true,
        confirmingDiscard: null,
        error: "",
      }).run(RevealRow.make({ id: msg.id }));
    },
    ToggleDetails: ($) => {
      const m = $.model;
      return $.evolve({
        ...(m.path === "inbox" ? { split: !m.split } : { details: null }),
        confirmingDiscard: null,
        error: "",
      });
    },
    ShowFilters: ($, msg) => $.evolve({ filtering: msg.open }),
    Select: ($, msg) => $.evolve({ selected: msg.ids }),
    Dismiss: ($) => $.evolve({ notice: null }),
  },
  subscriptions,
  view,
}).pipe(Component.provide(commands));
const root = document.getElementById("root");
if (!root) throw Error("Missing root");
Effect.tryPromise(read).pipe(
  Effect.matchEffect({
    onFailure: ({ cause }) =>
      Effect.sync(() => {
        root.textContent =
          "Could not open Incident Workbench." +
          (cause instanceof Error ? " " + cause.message : "");
      }),
    onSuccess: (snapshot) =>
      BrowserHost.mount(App, { snapshot }, root).pipe(
        Layer.provide(FrameBrowser.layer({ themeStorageKey })),
        Layer.launch,
      ),
  }),
  Effect.runFork,
);
