import { Html } from "effect/ui/html";
import { Schema } from "effect";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import { Conversation } from "../genie/conversation";
import { Actions } from "../genie/messages";
import { hotspotsContext } from "./context";
import { Model, init } from "./model";
import { Message } from "./messages";
import { updateGps } from "./update";
import { hotspotsView } from "./view";

export const HotspotsPage = Html.component({
  name: "HotspotsPage",
  restore: ({ endpoint }, { query }) => ({ ...init(query), endpoint }),
  model: Model,
  message: Message,
  props: Schema.Struct({ query: Schema.String, filters: Filters }),
  reads: {
    conversation: {
      provider: Conversation,
      report: (model, { filters }) => ({
        filters,
        context: hotspotsContext(model, filters),
      }),
    },
  },
}).make({
  init: ($) => init($.props.query),
  onPropsChange: ({ query }, previous) =>
    query === previous.query ? undefined : Message.ChangedQuery({ query }),
  update: ($, message) => {
    const model = $.model;
    return message._tag === "RequestedAnalysis"
      ? $.send(
          Conversation,
          Actions.OpenGenie({
            context: hotspotsContext(model, $.props.filters),
            question:
              "Explain the spatial pattern and the selected area, including any limits of this map.",
          }),
        )
      : updateGps(model, message);
  },
  view: (h, model) => hotspotsView(h, model, h.props),
});
