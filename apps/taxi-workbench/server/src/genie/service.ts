import { Context, Effect, Layer, Schema } from "effect";
import {
  GeniePermissionDenied,
  GenieMessageUnavailable,
  type GenieAnswer,
  previewTable,
  GenieResponseError,
  GenieChat,
  GenieDownload,
  GenieId,
  GenieAgent,
} from "@effective-analytics/databricks-genie";
import {
  type GenieInput,
  type GenieOperation,
  type GeniePollProgress,
  type GenieProgress,
  type GenieQueryPath,
  type GenieReply,
  genieResultTimeoutMs,
} from "@effective-analytics/taxi-contracts/genie";
import { genie } from "@effective-analytics/databricks-genie/workspace";
import { makeAdmission } from "@effective-analytics/databricks-workspace";
import {
  GenieAgentModeUnavailable,
  GenieFailed,
  OperationTimeout,
  permissionDenied,
  type WorkspaceRequestError,
  UpstreamError,
  unavailable,
} from "../errors.js";
import { Settings } from "../settings.js";
import { taxiQuestion } from "../taxi/genie.js";
import { withGenieAccess } from "./access.js";

const isGenieId = Schema.is(GenieId);

const genieReply = (
  operation: GenieOperation,
  { attachments, warning }: GenieAnswer,
): GenieReply => {
  const undisplayedCount =
    (warning?.count ?? 0) +
    attachments.filter(({ kind }) => kind !== "text" && kind !== "query")
      .length;
  return {
    ...operation,
    ...(undisplayedCount > 0
      ? {
          warning: {
            kind: "unsupported-attachments",
            count: undisplayedCount,
          },
        }
      : {}),
    text: attachments
      .filter((attachment) => attachment.kind === "text")
      .map((attachment) => attachment.content)
      .join("\n\n"),
    queries: attachments
      .filter((attachment) => attachment.kind === "query")
      .map((query) => ({
        ...(operation.mode !== "agent" && isGenieId(query.attachmentId)
          ? { attachmentId: query.attachmentId }
          : {}),
        sql: query.sql,
        description: query.description ?? "Query result",
        ...previewTable(query),
      })),
  };
};

type GenieProtocolError =
  | WorkspaceRequestError
  | GenieResponseError
  | GeniePermissionDenied;

const mapProtocolError = (error: GenieProtocolError) => {
  if (error instanceof GenieResponseError) {
    return new UpstreamError({
      service: "genie",
      message:
        "Genie returned an unexpected response. Retry retrieving this answer.",
      cause: error.cause,
    });
  }
  if (error instanceof GeniePermissionDenied) {
    return permissionDenied(
      error.source === "warehouse"
        ? "Even Genie needs permission to answer this question."
        : "This Genie result is under lock. You need permission to read it.",
    );
  }
  return error;
};

const makeGenieOperations = Effect.gen(function* () {
  const settings = yield* Settings;
  const spaceId = settings.genieSpaceId.trim();
  if (!settings.host || !spaceId)
    return yield* Effect.fail(
      unavailable(
        "genie",
        "Genie is required. Set DATABRICKS_HOST and GENIE_SPACE_ID.",
      ),
    );
  const {
    chat: client,
    agent,
    downloads,
  } = yield* genie(spaceId, {
    allowDatabricksStorageProxy: !!settings.appName,
  });
  const admitSubmission = makeAdmission({
    concurrency: settings.genieConcurrency,
    timeout: "30 seconds",
    onTimeout: () =>
      new OperationTimeout({
        service: "genie",
        message:
          "Genie submission timed out while waiting or running. Try again.",
      }),
  });
  const admitDownload = makeAdmission({
    concurrency: settings.genieConcurrency,
    timeout: genieResultTimeoutMs,
    onTimeout: () =>
      new OperationTimeout({
        service: "genie_csv",
        message:
          "Genie CSV export timed out while waiting or running. Try again.",
      }),
  });
  const downloadCsv = (reference: GenieQueryPath) =>
    downloads.download(reference).pipe(
      Effect.mapError((error) =>
        error instanceof GenieDownload.DownloadError
          ? new UpstreamError({
              service: "genie_csv",
              message: error.message,
            })
          : error,
      ),
      admitDownload.scoped,
    );

  const agentReference = ({ conversationId, messageId }: GenieOperation) => ({
    conversationId,
    responseId: messageId,
  });

  const submit = (input: typeof GenieInput.Type) => {
    const question = {
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      content: taxiQuestion(settings.tripSnapshotTable, input),
    };
    const submitted =
      input.mode === "agent"
        ? agent.submit(question).pipe(
            Effect.map(({ conversationId, responseId }): GenieOperation => ({
              conversationId,
              messageId: responseId,
              mode: "agent",
            })),
          )
        : client.submit(question);
    return submitted.pipe(
      Effect.mapError((error) =>
        input.mode === "agent" &&
        error._tag === "UpstreamError" &&
        error.upstreamStatus === 404 &&
        error.upstreamCode === "FEATURE_DISABLED"
          ? new GenieAgentModeUnavailable({
              message:
                "Agent mode is disabled in this Databricks workspace. Select Chat, or ask a workspace admin about Agent mode access.",
            })
          : mapProtocolError(error),
      ),
      admitSubmission.effect,
    );
  };

  const poll = (operation: GenieOperation) => {
    const progress: Effect.Effect<GeniePollProgress, GenieProtocolError> =
      operation.mode !== "agent"
        ? client.poll(operation)
        : agent.poll(agentReference(operation)).pipe(
            Effect.map((progress): GeniePollProgress => {
              const { state, status } = progress;
              if (state === "unresolved")
                return { ...operation, mode: "agent", state, status };
              return {
                ...operation,
                state,
                status,
                ...(progress.phase === undefined
                  ? {}
                  : { phase: progress.phase }),
              };
            }),
          );
    return progress.pipe(Effect.mapError(mapProtocolError));
  };

  const cancel = (operation: GenieAgent.Operation) =>
    agent.cancel(operation).pipe(
      Effect.map(
        ({ conversationId, responseId, state, status }): GenieProgress => ({
          conversationId,
          messageId: responseId,
          mode: "agent",
          state,
          status,
        }),
      ),
      Effect.mapError(mapProtocolError),
    );

  const result = (operation: GenieOperation) => {
    const response: Effect.Effect<
      GenieAnswer,
      | GenieProtocolError
      | GenieMessageUnavailable
      | GenieChat.QueryFailed
      | GenieChat.QueryUnavailable
    > =
      operation.mode === "agent"
        ? agent.result(agentReference(operation))
        : client.result(operation);
    return response.pipe(
      Effect.catchTags({
        GenieMessageUnavailable: ({ state, status }) =>
          Effect.fail(
            new GenieFailed({
              status,
              message:
                state === "failed"
                  ? `Genie could not complete this question (${status}).`
                  : state === "unresolved"
                    ? "Genie has not made this response visible yet. Resume to check it again."
                    : "This answer is still processing. Resume waiting for it.",
            }),
          ),
        GenieQueryFailed: () =>
          Effect.fail(
            new GenieFailed({
              status: "FAILED",
              message: "Genie could not execute the query for this answer.",
            }),
          ),
        GenieQueryUnavailable: ({ state, status }) =>
          Effect.fail(
            new GenieFailed({
              status,
              message:
                state === "pending"
                  ? "The query is still running. Retry retrieving this answer."
                  : `The query result is no longer available (${status}).`,
            }),
          ),
      }),
      Effect.mapError((error) =>
        error instanceof GenieFailed ? error : mapProtocolError(error),
      ),
      Effect.map((answer) => genieReply(operation, answer)),
      Effect.timeoutOrElse({
        duration: genieResultTimeoutMs,
        orElse: () =>
          Effect.fail(
            new OperationTimeout({
              service: "genie",
              message:
                "Downloading the answer timed out. Retry retrieving this answer.",
            }),
          ),
      }),
    );
  };

  return { submit, poll, cancel, result, downloadCsv };
});

export type GenieOperations = Effect.Success<typeof makeGenieOperations>;
const makeGenie = makeGenieOperations.pipe(Effect.flatMap(withGenieAccess));

export class Genie extends Context.Service<
  Genie,
  Effect.Success<typeof makeGenie>
>()("app/Genie") {
  static readonly layer = Layer.effect(this, makeGenie);
}

export type GenieViewer = Effect.Success<
  ReturnType<(typeof Genie.Service)["forViewer"]>
>;
