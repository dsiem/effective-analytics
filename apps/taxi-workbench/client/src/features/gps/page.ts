import { Subscription } from "effect/ui";
import { Html } from "effect/ui/html";
import { Schema, Stream } from "effect";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import { Conversation } from "../genie/conversation";
import { Actions } from "../genie/messages";
import { gpsContext } from "./context";
import { Model, init } from "./model";
import { Message } from "./messages";
import { gpsForQuery, updateGps } from "./update";
import { gpsMapView } from "./view";

export const GpsPage = Html.component({
  name: "GpsPage",
  restore: ({ endpoint }, { query }) => ({ ...init(query), endpoint }),
  model: Model,
  message: Message,
  props: Schema.Struct({ query: Schema.String, filters: Filters }),
  reads: {
    conversation: {
      provider: Conversation,
      report: (model, { query, filters }) => ({
        filters,
        context: gpsContext(gpsForQuery(model, query), filters),
      }),
    },
  },
}).make({
  init: ($) => init($.props.query),
  subscriptions: ({ props }) => [
    Subscription.make("gps-query", props.query, () =>
      Stream.succeed(Message.ChangedQuery()),
    ),
  ],
  update: ($, message) => {
    const model = gpsForQuery($.model, $.props.query);
    return message._tag === "RequestedAnalysis"
      ? $.set(model).send(
          Conversation,
          Actions.OpenGenie({
            context: gpsContext(model, $.props.filters),
            question:
              "Explain the spatial pattern and the selected area, including any limits of this map.",
          }),
        )
      : updateGps(model, message);
  },
  view: (h, model) => gpsMapView(h, gpsForQuery(model, h.props.query), h.props),
});
