import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { Schema } from "effect";
import {
  Filters,
  sameFilters,
} from "@effective-analytics/taxi-contracts/filters";
import { Conversation, ReportContext } from "../genie/conversation";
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
      args: ({ props, model }) =>
        model.cancelled ? undefined : { query: props.filters },
      dropPrevious: true,
      restore: false,
    },
  },
})
  .make({
    onPropsChange: ({ filters }, previous) =>
      sameFilters(filters, previous.filters)
        ? undefined
        : Message.FiltersChanged(),
    init,
    update: {
      FiltersChanged: ($) => $.evolve({ cancelled: false, day: null }),
      Cancel: ($) => $.evolve({ cancelled: true }),
      SelectedDay: ($, { day }) =>
        $.evolve({ day: $.model.day === day ? null : day }),
      SelectedMetric: ($, { series }) => $.evolve({ series }),
      RequestedAnalysis: ($, request) =>
        $.send(Conversation, Actions.OpenGenie(request)),
      ClickedRetry: ($) =>
        $.model.cancelled
          ? $.evolve({ cancelled: false })
          : $.run(RefreshOverview.make({ filters: $.props.filters })),
    },
    view: (h, model) =>
      ReportContext(h, {
        props: {
          filters: h.props.filters,
          context: overviewContext(model, h.queries.overview),
        },
        view: () =>
          overviewView(h, model, { ...h.props, overview: h.queries.overview }),
      }),
  })
  .pipe(Component.provide(TripOverview.layer));
