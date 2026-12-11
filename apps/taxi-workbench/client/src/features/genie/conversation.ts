import { Component } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { Layer, Schema, Struct } from "effect";
import {
  RestoreConversation,
  RetrieveQuestion,
  StopQuestion,
  SubmitQuestion,
} from "./commands";
import { composerRef } from "./focus";
import { Actions, Events, Message } from "./messages";
import { ConversationProps, Displayed, Model, init } from "./model";
import { subscriptions } from "./subscription";
import { pageContext, updateConversation } from "./update";
import { genieHelperView } from "./view";

export const Conversation = Html.component({
  name: "Conversation",
  restore: false,
  props: ConversationProps,
  model: Model,
  message: Message,
  events: Events,
  shares: {
    value: ({ model, props }) => ({
      model,
      mobile: props.mobile,
      filters: props.filters,
      context: pageContext(props, model.displayed),
    }),
    receives: Struct.keys(Actions.cases),
    collects: {
      schema: Displayed,
      onChange: ([displayed]) =>
        Message.DisplayedContext({ displayed: displayed ?? null }),
    },
  },
}).make({
  init: ($) => $.set(init()).run(RestoreConversation.make()),
  update: updateConversation,
  subscriptions: ({ model }) => subscriptions(model),
  parts: (p, model) => ({
    trigger: p.part("button", (b) =>
      b
        .attrs({
          "aria-haspopup": "dialog",
          "aria-controls": model.panel ? "genie-helper" : undefined,
          "aria-expanded": model.panel ? "true" : "false",
        })
        .on(
          "click",
          model.panel
            ? Actions.CloseGenie()
            : Actions.OpenGenie({ context: null, question: null }),
        ),
    ),
  }),
});
export const conversationCommands = Layer.mergeAll(
  RestoreConversation.layer,
  SubmitQuestion.layer,
  StopQuestion.layer,
  RetrieveQuestion.layer,
);

export const ConversationSurface = Html.component({
  name: "ConversationSurface",
  restore: false,
  props: Schema.Struct({ visible: Schema.Boolean }),
  model: Schema.Null,
  message: Actions,
  reads: {
    conversation: {
      provider: Conversation,
      onChange: ({ model, context }) =>
        model.panel?.result && model.panel.result.page !== context.page
          ? Actions.ShowResult({ id: null })
          : undefined,
    },
  },
}).make({
  init: () => null,
  update: ($, action) => {
    const sent = $.send(Conversation, action);
    return action._tag === "EditQuestion"
      ? sent.run(HtmlCommand.focus(composerRef, () => Component.noop))
      : sent;
  },
  view: (h) => {
    const inputs = h.reads.conversation;
    return h.div
      .class("contents")
      .children(
        h.props.visible &&
          inputs.model.panel !== null &&
          genieHelperView(h, inputs.model, inputs),
      );
  },
});

export const OverviewContext = Html.component({
  name: "OverviewContext",
  props: Displayed,
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    conversation: { provider: Conversation, report: (_, props) => props },
  },
}).make({ init: () => null, update: ($) => $.model, parts: () => ({}) });
