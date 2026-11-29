import { Component, Head, Router } from "@effect/ui";
import { Html } from "@effect/ui/html";
import {
  frameSubscriptions,
  frameCommands,
} from "@dsiem/workbench-ui/workspace-frame";
import * as Layout from "@dsiem/workbench-ui/frame-layout";
import * as Theme from "@dsiem/workbench-ui/frame-theme";
import { Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { inspection } from "../features/trips/records";
import { SubmitAnalysisRun } from "../features/analysis-runs/commands";
import { conversationCommands } from "../features/genie/conversation";
import { Message } from "./message";
import { Model } from "./model";
import { Metadata, Viewer } from "./queries";
import { AppRoute, nextRunAccessVisit } from "./route";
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
        route: $.props.route,
        navigationSequence: 0,
        runAccessVisit: 0,
        layout: Layout.restore(Layout.init(), $.props),
        theme: theme.model,
      }).run(...(theme.commands ?? []));
    },
    update: ($, message) => {
      const model = $.model;
      switch (message._tag) {
        case "ChangedRoute": {
          const layout = Layout.closeNavigation(model.layout);
          return $.evolve({
            route: message.route,
            navigationSequence: message.navigationSequence,
            runAccessVisit: nextRunAccessVisit(
              model.runAccessVisit,
              model.route,
              message.route,
            ),
            layout,
          });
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
        inspection.editor.layer,
      ),
    ),
  );
