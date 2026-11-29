import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { Filters } from "@dsiem/taxi-contracts/filters";
import { Conversation } from "../genie/conversation";
import { Actions } from "../genie/messages";
import { gpsContext } from "./context";
import { Model, init } from "./model";
import { Message } from "./messages";
import { updateGps } from "./update";
import { gpsMapView } from "./view";

export const GpsPage = Html.component({
  name: "GpsPage",
  restore: ({ endpoint }) => ({ ...init(), endpoint }),
  model: Model,
  message: Message,
  props: Schema.Struct({ query: Schema.String, filters: Filters }),
  reads: {
    conversation: {
      owner: Conversation,
      report: (model, { filters }) => ({
        filters,
        context: gpsContext(model, filters),
      }),
    },
  },
}).make({
  init,
  update: ($, message) =>
    message._tag === "RequestedAnalysis"
      ? $.send(Conversation, Actions.OpenGenie(message))
      : updateGps($.model, message, $.props),
  view: (h, model) => gpsMapView(h, model, h.props),
});
