import { Effect, Schema } from "effect";
import { Command } from "effect/ui";
import {
  ApiError,
  genieAccessHeaders,
} from "@effective-analytics/taxi-contracts/api";
import {
  GenieOperation,
  genieResultTimeoutMs,
} from "@effective-analytics/taxi-contracts/genie";
import { clientRequests } from "../../lib/api-client";
import { failure } from "../../lib/command-result";
import { Message as M } from "./messages";
import { History, ResultId, StoppingTurn, Turn, turnBase } from "./model";
const genieStorageKey = "databricks-effect-app.genie.v2";

export class RestoreConversation extends Command.Service<RestoreConversation>()(
  "RestoreConversation",
  { success: M.cases.RestoredConversation },
) {
  static readonly layer = this.toLayer(() =>
    Effect.sync(() => {
      let turns: typeof History.Type = [];
      let persistenceError = "";
      try {
        const stored = sessionStorage.getItem(genieStorageKey);
        if (stored)
          turns = Schema.decodeUnknownSync(History)(JSON.parse(stored)).map(
            (turn) =>
              turn.state === "submitting"
                ? {
                    ...turnBase(turn),
                    state: "submission-unknown" as const,
                    error:
                      "The submission response was lost. The question may have been accepted. Check Genie before submitting it again.",
                  }
                : turn.state === "stopping"
                  ? {
                      ...turnBase(turn),
                      operation: turn.operation,
                      state: "waiting" as const,
                    }
                  : turn,
          );
      } catch {
        persistenceError =
          "Conversation recovery is unavailable in this browser session.";
      }
      return M.RestoredConversation({ turns, persistenceError });
    }),
  );
}

export class SubmitQuestion extends Command.Service<SubmitQuestion>()(
  "SubmitQuestion",
  {
    args: { turn: Turn, conversation: Schema.NullOr(GenieOperation) },
    success: M.cases.ChangedTurn,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      clientRequests,
      (request) =>
        ({ turn, conversation }) =>
          request((client) =>
            client.genie.submit({
              headers: genieAccessHeaders(conversation?.grant),
              payload: {
                content: turn.question,
                ...(turn.mode ? { mode: turn.mode } : {}),
                ...(turn.filters ? { filters: turn.filters } : {}),
                ...(turn.context && turn.context.page !== "trips"
                  ? { context: turn.context }
                  : {}),
                ...(conversation
                  ? { conversationId: conversation.conversationId }
                  : {}),
              },
            }),
          ).pipe(
            Effect.scoped,
            Effect.match({
              onSuccess: (operation) =>
                M.ChangedTurn({
                  turn: { ...turnBase(turn), state: "waiting", operation },
                }),
              onFailure: (error) => {
                const problem = failure(error);
                const agentUnavailable =
                  turn.mode === "agent" &&
                  Schema.is(ApiError)(error) &&
                  error.error.code === "genie_agent_mode_unavailable";
                const rejected =
                  agentUnavailable ||
                  (Schema.is(ApiError)(error) &&
                    (error.error.code === "invalid_request" ||
                      error.error.code === "permission_denied" ||
                      ("upstreamStatus" in error.error &&
                        [400, 401, 403, 404, 409, 422, 429].includes(
                          error.error.upstreamStatus ?? 0,
                        ))));
                return M.ChangedTurn({
                  turn: {
                    ...turnBase(turn),
                    state: agentUnavailable
                      ? "agent-mode-unavailable"
                      : rejected
                        ? "submission-rejected"
                        : "submission-unknown",
                    error:
                      typeof problem !== "string"
                        ? problem
                        : rejected
                          ? `The question was rejected. ${problem}`
                          : `${problem} The question may have been accepted. Check Genie before submitting it again.`,
                  },
                });
              },
            }),
          ),
    ),
  );
}
export class StopQuestion extends Command.Service<StopQuestion>()(
  "StopQuestion",
  {
    args: { turn: StoppingTurn },
    success: M.cases.ChangedTurn,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(clientRequests, (request) => ({ turn }) => {
      const { operation } = turn;
      const accepted = { ...turnBase(turn), operation };
      return request((client) =>
        client.genie.cancel({
          headers: genieAccessHeaders(operation.grant),
          params: {
            conversationId: operation.conversationId,
            responseId: operation.messageId,
          },
        }),
      ).pipe(
        Effect.scoped,
        Effect.mapError(failure),
        Effect.match({
          onSuccess: ({ state, status }) => {
            switch (state) {
              case "cancelled":
                return M.ChangedTurn({
                  turn: { ...accepted, state: "cancelled" },
                });
              case "completed":
                return M.ChangedTurn({
                  turn: { ...accepted, state: "retrieving" },
                });
              case "failed":
                return M.ChangedTurn({
                  turn: {
                    ...accepted,
                    state: "failed",
                    error: `Genie could not complete this question (${status}).`,
                  },
                });
              case "pending":
                return M.ChangedTurn({
                  turn: { ...accepted, state: "waiting" },
                });
            }
          },
          onFailure: (error) =>
            M.ChangedTurn({
              turn: {
                ...accepted,
                state: "paused",
                stage: "waiting",
                error:
                  typeof error === "string"
                    ? "Stop could not be confirmed. Resume waiting to check the response."
                    : error,
              },
            }),
        }),
      );
    }),
  );
}

export class RetrieveQuestion extends Command.Service<RetrieveQuestion>()(
  "RetrieveQuestion",
  {
    args: { turn: Turn },
    success: M.cases.ChangedTurn,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(clientRequests, (request) => ({ turn }) => {
      if (!("operation" in turn))
        return Effect.succeed(M.ChangedTurn({ turn }));
      const operation = turn.operation;
      return request(
        (client) =>
          client.genie.result({
            headers: genieAccessHeaders(operation.grant),
            params: operation,
            query: operation.mode ? { mode: operation.mode } : {},
          }),
        genieResultTimeoutMs + 15_000,
      ).pipe(
        Effect.scoped,
        Effect.mapError(failure),
        Effect.match({
          onSuccess: (reply) =>
            M.ChangedTurn({
              turn: { ...turnBase(turn), state: "complete", reply },
            }),
          onFailure: (error) =>
            M.ChangedTurn({
              turn:
                typeof error !== "string"
                  ? {
                      ...turnBase(turn),
                      operation,
                      error,
                      state: "failed",
                    }
                  : {
                      ...turnBase(turn),
                      operation,
                      error,
                      state: "paused",
                      stage: "retrieving",
                    },
            }),
        }),
      );
    }),
  );
}
export const PersistConversation = Command.make(
  "PersistConversation",
  { args: { turns: History }, mode: "queue" },
  ({ turns }) =>
    Effect.sync(() => {
      try {
        sessionStorage.setItem(genieStorageKey, JSON.stringify(turns));
        return M.Persisted({ error: "" });
      } catch {
        return M.Persisted({
          error:
            "Conversation recovery could not be saved. Keep this tab open to retain the answer.",
        });
      }
    }),
);
export const CopySql = Command.make(
  "CopySql",
  { args: { id: ResultId, sql: Schema.String } },
  ({ id, sql }) =>
    Effect.tryPromise(() => navigator.clipboard.writeText(sql)).pipe(
      Effect.match({
        onSuccess: () => M.CopiedSql({ outcome: { id, status: "copied" } }),
        onFailure: () => M.CopiedSql({ outcome: { id, status: "failed" } }),
      }),
    ),
);
