import { Notice } from "../../lib/request-state";
import { Option, Schema } from "effect";
import {
  GenieAgentPhase,
  GenieContext,
  GenieMode,
  GenieModeQuery,
  GenieOperation,
  GenieReply,
} from "@effective-analytics/taxi-contracts/genie";
import { Filters } from "@effective-analytics/taxi-contracts/filters";

// Keep the Records title in local history. Only workspace filters go to Genie.
export const sharesPageContext = (context: GenieContext) =>
  context.page !== "trips";

export const TurnBase = {
  id: Schema.String,
  question: Schema.String,
  filters: Schema.optionalKey(Filters),
  context: Schema.optionalKey(GenieContext),
  ...GenieModeQuery.fields,
};
export const StoppingTurn = Schema.Struct({
  ...TurnBase,
  state: Schema.Literal("stopping"),
  operation: GenieOperation,
});
export const SubmittingTurn = Schema.Struct({
  ...TurnBase,
  state: Schema.Literal("submitting"),
});
const activeFields = {
  ...TurnBase,
  phase: Schema.optionalKey(GenieAgentPhase),
  operation: GenieOperation,
};
export const RetrievingTurn = Schema.Struct({
  ...activeFields,
  state: Schema.Literal("retrieving"),
});
export const Turn = Schema.Union([
  StoppingTurn,
  Schema.Struct({
    ...TurnBase,
    state: Schema.Literal("cancelled"),
    operation: GenieOperation,
  }),
  SubmittingTurn,
  Schema.Struct({
    ...TurnBase,
    state: Schema.Literals([
      "submission-rejected",
      "submission-unknown",
      "agent-mode-unavailable",
    ]),
    error: Notice,
  }),
  Schema.Struct({ ...activeFields, state: Schema.Literal("waiting") }),
  RetrievingTurn,
  Schema.Struct({
    ...TurnBase,
    state: Schema.Literal("paused"),
    operation: GenieOperation,
    stage: Schema.Literals(["waiting", "retrieving"]),
    error: Notice,
  }),
  Schema.Struct({
    ...TurnBase,
    state: Schema.Literal("failed"),
    operation: GenieOperation,
    error: Notice,
  }),
  Schema.Struct({
    ...TurnBase,
    state: Schema.Literal("complete"),
    reply: GenieReply,
  }),
]);
export type Turn = typeof Turn.Type;
export const turnBase = ({ id, question, filters, context, mode }: Turn) => ({
  id,
  question,
  ...(filters ? { filters } : {}),
  ...(context ? { context } : {}),
  ...(mode ? { mode } : {}),
});
export const History = Schema.Array(Turn);
export const Displayed = Schema.Struct({
  filters: Filters,
  context: GenieContext,
});
export const ConversationProps = Schema.Struct({
  mobile: Schema.Boolean,
  filters: Schema.NullOr(Filters),
  fallback: GenieContext,
});
export type ConversationProps = typeof ConversationProps.Type;
export const ResultId = Schema.String.pipe(Schema.brand("GenieResultId"));
export const resultId = (turnId: Turn["id"], index: number) =>
  ResultId.make(JSON.stringify([turnId, index]));

export const CopyOutcome = Schema.Struct({
  id: ResultId,
  status: Schema.Literals(["copied", "failed"]),
});

const Panel = Schema.Struct({
  expanded: Schema.Boolean,
  result: Schema.NullOr(
    Schema.Struct({ id: ResultId, page: GenieContext.fields.page }),
  ),
});

export const Model = Schema.Struct({
  displayed: Schema.NullOr(Displayed),
  panel: Schema.NullOr(Panel),
  genieDraft: Schema.String,
  genieMode: GenieMode,
  genieSelection: Schema.Option(GenieContext),
  turns: History,
  clearingConversation: Schema.Boolean,
  persistenceError: Schema.String,
  clipboard: Schema.NullOr(CopyOutcome),
});

export type Model = typeof Model.Type;

export const activeTurn = (model: Model) =>
  model.turns.findLast(
    (turn) =>
      turn.state === "submitting" ||
      turn.state === "waiting" ||
      turn.state === "stopping" ||
      turn.state === "retrieving",
  );

export const busy = (model: Model) =>
  model.clearingConversation || activeTurn(model) !== undefined;

export const stoppableOperation = (turn: Turn) =>
  (turn.state === "waiting" ||
    (turn.state === "paused" && turn.stage === "waiting")) &&
  turn.operation.mode === "agent"
    ? turn.operation
    : undefined;

export const init = (): Model => ({
  displayed: null,
  panel: null,
  genieDraft: "",
  genieMode: "chat",
  genieSelection: Option.none(),
  turns: [],
  clearingConversation: false,
  persistenceError: "",
  clipboard: null,
});
