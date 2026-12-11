import { Notice } from "../../lib/request-state";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import {
  GenieAgentPhase,
  GenieContext,
  GenieMode,
  GenieOperation,
} from "@effective-analytics/taxi-contracts/genie";
import { CopyOutcome, Displayed, History, ResultId, Turn } from "./model";

export const PollTarget = Schema.Struct({
  id: Schema.String,
  operation: GenieOperation,
});

const PollOutcome = Schema.Union([
  Schema.Struct({ state: Schema.Literal("waiting"), phase: GenieAgentPhase }),
  Schema.Struct({ state: Schema.Literal("retrieving") }),
  Schema.Struct({ state: Schema.Literal("cancelled") }),
  Schema.Struct({
    state: Schema.Literal("paused"),
    stage: Schema.Literal("waiting"),
    error: Notice,
  }),
  Schema.Struct({ state: Schema.Literal("failed"), error: Notice }),
]);

const actions = {
  CloseGenie: {},
  DismissGenie: {},
  ShowResult: { id: Schema.NullOr(ResultId) },
  OpenGenie: {
    context: Schema.NullOr(GenieContext),
    question: Schema.NullOr(Schema.String),
  },
  ExpandGenie: {},
  ClearSelection: {},
  GenieDraft: { value: Schema.String },
  SetGenieMode: { mode: GenieMode },
  SubmittedQuestion: {},
  SendQuestion: { question: Schema.String },
  ResumeTurn: { id: Schema.String },
  RetryInChat: { id: Schema.String },
  StopTurn: { id: Schema.String },
  EditQuestion: { question: Schema.String },
  NewConversation: {},
  CopySql: { id: ResultId, sql: Schema.String },
};
export const Actions = UiSchema.TaggedEnum(actions);
export type Action = typeof Actions.Type;

export const Events = UiSchema.TaggedEnum({ Opened: {} });
export const Message = UiSchema.TaggedEnum({
  DisplayedContext: { displayed: Schema.NullOr(Displayed) },
  ...actions,
  RestoredConversation: { turns: History, persistenceError: Schema.String },
  ChangedTurn: { turn: Turn },
  PolledQuestion: {
    ...PollTarget.fields,
    outcome: PollOutcome,
  },
  Persisted: { error: Schema.String },
  ClearedConversation: { error: Schema.String },
  CopiedSql: { outcome: CopyOutcome },
});
export type Message = typeof Message.Type;
