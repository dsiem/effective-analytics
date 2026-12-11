import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { Schema } from "effect";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import { Conversation, OverviewContext } from "../genie/conversation";
import { Actions } from "../genie/messages";
import { overviewContext } from "./context";
import { Message } from "./messages";
import { Model, init } from "./model";
import { RefreshOverview, TripOverview } from "./query";
import { overviewView } from "./view";

export const OverviewPage = Html.component({
  name: "OverviewPage",
  props: Schema.Struct({
    filters: Filters,
    mobile: Schema.Boolean,
  }),
  model: Model,
  message: Message,
  queries: {
    overview: {
      query: TripOverview,
      args: ({ props }) => ({ filters: props.filters }),
      dropPrevious: true,
      restore: false,
    },
  },
})
  .make({
    init,
    update: {
      SelectedMetric: ($, { series }) => $.evolve({ series }),
      RequestedAnalysis: ($, request) =>
        $.send(Conversation, Actions.OpenGenie(request)),
      ClickedRetry: ($) =>
        $.run(RefreshOverview.make({ filters: $.props.filters })),
    },
    view: (h, model) =>
      OverviewContext(h, {
        props: {
          filters: h.props.filters,
          context: overviewContext(model, h.queries.overview),
        },
        view: () =>
          overviewView(h, model, { ...h.props, overview: h.queries.overview }),
      }),
  })
  .pipe(Component.provide(TripOverview.layer));
