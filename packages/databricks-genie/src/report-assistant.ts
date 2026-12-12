import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Context, Data, Effect, Layer, type Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { analysisQuestion } from "./analysis-context.js";
import { previewTable } from "./answer.js";
import * as GenieChat from "./chat.js";

export const Receipt = Schema.Struct({
  ...GenieChat.Operation.fields,
  signature: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{43}$/)),
});
export type Receipt = typeof Receipt.Type;

type Dataset = Parameters<typeof analysisQuestion>[0];
type Config = {
  readonly host: string;
  readonly token: string | Redacted.Redacted<string>;
  readonly spaceId: string;
};

export class InvalidWorkspaceOrigin extends Data.TaggedError(
  "InvalidWorkspaceOrigin",
) {
  override readonly message =
    "DATABRICKS_HOST must be an HTTPS workspace origin.";
}

const workspaceOrigin = (host: string) => {
  const url = URL.parse(host);
  return url &&
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    url.pathname === "/" &&
    !url.search &&
    !url.hash
    ? url
    : undefined;
};

// Genie records request failures on spans before the assistant maps public errors.
const requestFailure = "Genie request failed." as const;

const requestJson = (
  origin: URL,
  token: Config["token"],
  { path, method, body }: GenieChat.Request,
) =>
  Effect.gen(function* () {
    const client = HttpClient.withScope(
      HttpClient.filterStatusOk(yield* HttpClient.HttpClient),
    );
    const request = HttpClientRequest.make(method)(new URL(path, origin)).pipe(
      HttpClientRequest.bearerToken(token),
      HttpClientRequest.setHeader("content-type", "application/json"),
    );
    const response = yield* client.execute(
      body ? yield* HttpClientRequest.bodyJson(request, body) : request,
    );
    return yield* response.json;
  }).pipe(
    Effect.scoped,
    Effect.mapError(() => requestFailure),
    Effect.provideService(FetchHttpClient.RequestInit, {
      redirect: "error",
      credentials: "omit",
    }),
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
  );

export function make(
  { spaceId, token, host }: Config,
  dataset: Dataset,
  send: typeof fetch = fetch,
) {
  const origin = workspaceOrigin(host);
  if (!origin) throw new InvalidWorkspaceOrigin();
  return makeAssistant(dataset, spaceId, (request) =>
    requestJson(origin, token, request).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, send),
    ),
  );
}

export class Assistant extends Context.Service<
  Assistant,
  ReturnType<typeof make>
>()("@effective-analytics/databricks-genie/report-assistant/Assistant") {}

export const layer = ({ spaceId, token, host }: Config, dataset: Dataset) =>
  Layer.effect(
    Assistant,
    Effect.gen(function* () {
      const origin = workspaceOrigin(host);
      if (!origin) return yield* new InvalidWorkspaceOrigin();
      const http = yield* HttpClient.HttpClient;
      return makeAssistant(dataset, spaceId, (request) =>
        requestJson(origin, token, request).pipe(
          Effect.provideService(HttpClient.HttpClient, http),
        ),
      );
    }),
  );

function makeAssistant(
  dataset: Dataset,
  spaceId: string,
  request: (
    request: GenieChat.Request,
  ) => Effect.Effect<unknown, typeof requestFailure>,
) {
  const client = GenieChat.make({ spaceId, request });
  const key = randomBytes(32);
  const sign = (id: string) =>
    createHmac("sha256", key).update(id).digest("base64url");
  const submit = (input: {
    question: string;
    continuation: string | null;
    filters: Schema.JsonObject;
    context: Schema.JsonObject;
  }) =>
    Effect.gen(function* () {
      const content = analysisQuestion(dataset, {
        content: input.question,
        filters: input.filters,
        context: input.context,
      });
      let conversationId: string | undefined;
      if (input.continuation !== null) {
        const parts = /^([a-zA-Z0-9-]{1,100})\.([a-zA-Z0-9_-]{43})$/.exec(
          input.continuation,
        );
        const id = parts?.[1],
          signature = parts?.[2];
        if (
          !id ||
          !signature ||
          !timingSafeEqual(Buffer.from(signature), Buffer.from(sign(id)))
        )
          return yield* Effect.fail({
            _tag: "ExpiredContinuation" as const,
            message: "Start a new conversation.",
          });
        conversationId = id;
      }
      const operation = yield* client
        .submit({
          content,
          ...(conversationId ? { conversationId } : {}),
        })
        .pipe(
          Effect.timeout("2 minutes"),
          Effect.mapError(() => ({
            _tag: "SubmissionUnconfirmed" as const,
            message:
              "Could not confirm submission. Check the conversation history before retrying.",
          })),
        );
      return {
        ...operation,
        signature: sign(
          `turn:${operation.conversationId}:${operation.messageId}`,
        ),
      };
    });

  const resume = (accepted: Receipt) =>
    Effect.gen(function* () {
      if (
        !Schema.is(Receipt)(accepted) ||
        !timingSafeEqual(
          Buffer.from(accepted.signature),
          Buffer.from(
            sign(`turn:${accepted.conversationId}:${accepted.messageId}`),
          ),
        )
      ) {
        return yield* Effect.fail({
          _tag: "InvalidReceipt" as const,
          message: "This server cannot resume that turn.",
        });
      }
      const operation = {
        conversationId: accepted.conversationId,
        messageId: accepted.messageId,
      };
      const result = yield* client.complete(operation).pipe(
        Effect.mapError(() => ({
          _tag: "AnswerUnavailable" as const,
          accepted,
          message: "Could not retrieve the answer for the accepted turn.",
        })),
      );
      return {
        continuation:
          operation.conversationId + "." + sign(operation.conversationId),
        text: result.attachments.flatMap((a) =>
          a.kind === "text" ? [a.content] : [],
        ),
        tables: result.attachments.flatMap((a) =>
          a.kind === "query" ? [previewTable(a)] : [],
        ),
      };
    });
  const ask = (input: Parameters<typeof submit>[0]) =>
    submit(input).pipe(Effect.flatMap(resume));
  return Object.assign(ask, { submit, resume });
}
