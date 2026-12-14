import { Command, Component, Head, Router } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  frameSubscriptions,
  frameCommands,
} from "@effective-analytics/workbench-ui/workspace-frame";
import * as Layout from "@effective-analytics/workbench-ui/frame-layout";
import * as Theme from "@effective-analytics/workbench-ui/frame-theme";
import { Equal, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { tripComments } from "../features/trips/records";
import { SubmitAnalysisRun } from "../features/analysis-runs/commands";
import { conversationCommands } from "../features/genie/conversation";
import { Message } from "./message";
import { Model } from "./model";
import { Metadata, Viewer } from "./queries";
import { LoadSavedFilterShortcuts } from "../features/saved-filters/commands";
import * as SavedFilters from "../features/saved-filters/model";
import {
  leaveExplore,
  updateSavedFilters,
} from "../features/saved-filters/update";
import { writes } from "../features/saved-filters/workflow";
import {
  appliedFilters,
  AppRoute,
  nextRunAccessVisit,
  scopeSearch,
  showsExplore,
} from "./route";
import { pageTitle, view } from "./view";

const layoutMessage = (message: Layout.Message) =>
  Message.ChangedLayout({ message });
const themeMessage = (message: Theme.Message) =>
  Message.ChangedTheme({ message });
export const Workbench = Html.component({
  name: "Workbench",
  restore: false,
  props: Schema.Struct({
    route: AppRoute,
    mobile: Schema.Boolean,
    sidebar: Schema.Boolean,
    themePreference: Theme.ThemePreference,
  }),
  model: Model,
  message: Message,
  queries: {
    metadata: { query: Metadata, args: () => ({}) },
    viewer: { query: Viewer, args: () => ({}) },
  },
})
  .make({
    init: ($) => {
      const theme = Theme.restore(Theme.init(), $.props.themePreference);
      return $.set({
        savedFilters: SavedFilters.init(),
        route: $.props.route,
        filterVisit: 0,
        runAccessVisit: 0,
        layout: Layout.restore(Layout.init(), $.props),
        theme: theme.model,
      }).run(...(theme.commands ?? []));
    },
    update: ($, message) => {
      const model = $.model;
      switch (message._tag) {
        case "ChangedRoute": {
          const sameScope =
            (model.route._tag === "Trips" || model.route._tag === "Patterns") &&
            message.route._tag === model.route._tag &&
            Equal.equals(scopeSearch(model.route), scopeSearch(message.route));
          const step = $.evolve({
            route: message.route,
            filterVisit: sameScope
              ? model.filterVisit
              : message.navigationSequence,
            runAccessVisit: nextRunAccessVisit(
              model.runAccessVisit,
              model.route,
              message.route,
            ),
            layout: Layout.closeNavigation(model.layout),
          });
          return showsExplore(model.route) && !showsExplore(message.route)
            ? step
                .evolve({ savedFilters: leaveExplore(model.savedFilters) })
                .run(Command.interrupt(LoadSavedFilterShortcuts))
            : step;
        }
        case "SavedFilterAction": {
          const next = updateSavedFilters(model.savedFilters, message.action, {
            filters: showsExplore(model.route)
              ? Option.getOrNull(appliedFilters(model.route))
              : null,
          });
          return $.evolve({ savedFilters: next.model }).run(
            ...(next.commands ?? []).map((command) =>
              Command.map(command, (action) =>
                Component.isNoop(action)
                  ? action
                  : Message.SavedFilterAction({ action }),
              ),
            ),
          );
        }
        case "OpenedGenie":
          return $.evolve({ layout: Layout.closeNavigation(model.layout) });
        case "ChangedLayout": {
          const step = Layout.update(model.layout, message.message);
          return $.evolve({ layout: step.model }).run(...(step.commands ?? []));
        }
        case "ChangedTheme": {
          const step = Theme.update(model.theme, message.message);
          return $.evolve({ theme: step.model }).run(...(step.commands ?? []));
        }
      }
    },
    subscriptions: ({ model }) => [
      Router.subscription(AppRoute, model.route, (route, location) =>
        Message.ChangedRoute({ route, navigationSequence: location.seq }),
      ),
      ...frameSubscriptions<Message>(layoutMessage, themeMessage),
    ],
    head: ({ model }) => [Head.title(pageTitle(model))],
    view: (h, model) =>
      view(
        h,
        model,
        Option.getOrNull(AsyncResult.value(h.queries.metadata)),
        AsyncResult.getOrElse(h.queries.viewer, () => null),
      ),
  })
  .pipe(
    Component.provide(
      Layer.mergeAll(
        Metadata.layer,
        Viewer.layer,
        frameCommands,
        conversationCommands,
        SubmitAnalysisRun.layer,
        tripComments.editor.layer,
        LoadSavedFilterShortcuts.layer,
        writes.layer,
      ),
    ),
  );
