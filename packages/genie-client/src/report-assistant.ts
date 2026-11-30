import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Effect, Redacted, Schema } from "effect";
import { analysisQuestion } from "./analysis-context.js";
import * as GenieChat from "./chat.js";

export const Receipt = Schema.Struct({
  ...GenieChat.Operation.fields,
  signature: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{43}$/)),
});
export type Receipt = typeof Receipt.Type;

type Auth<E, R> =
  | {
      readonly mode: "app";
      readonly accessToken: Effect.Effect<Redacted.Redacted<string>, E, R>;
    }
  | {
      readonly mode: "user";
      readonly currentUser: Effect.Effect<
        {
          readonly id: string;
          readonly token: Redacted.Redacted<string>;
        },
        E,
        R
      >;
    };

export function make<E = never, R = never>(
  config: { readonly spaceId: string; readonly host: string } & (
    | { readonly token: string; readonly auth?: never }
    | { readonly auth: Auth<E, R>; readonly token?: never }
  ),
  dataset: { table: string; filterInstructions: string },
  send: typeof fetch = fetch,
) {
  const origin = new URL(config.host);
  if (
    origin.protocol !== "https:" ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash
  )
    throw new Error("DATABRICKS_HOST must be an HTTPS workspace origin.");

  const credential = Effect.gen(function* () {
    if (config.auth === undefined)
      return { id: null, token: Redacted.make(config.token) };
    if (config.auth.mode === "app")
      return { id: null, token: yield* config.auth.accessToken };
    const user = yield* config.auth.currentUser;
    if (!user.id.trim() || !Redacted.value(user.token).trim())
      return yield* Effect.fail({
        _tag: "MissingUserCredential" as const,
        message: "Sign in to use this report assistant.",
      });
    return user;
  });
  const key = randomBytes(32);
  const forRequest = Effect.map(credential, ({ id: subject, token }) => {
    const request = ({ path, method, body }: GenieChat.Request) =>
      Effect.tryPromise({
        try: async (signal) => {
          const response = await send(new URL(path, origin), {
            method,
            headers: {
              authorization: `Bearer ${Redacted.value(token)}`,
              "content-type": "application/json",
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
            signal,
            redirect: "error",
            credentials: "omit",
          });
          if (!response.ok)
            throw new Error(`Genie returned HTTP ${response.status}`);
          return response.json() as Promise<unknown>;
        },
        catch: () => ({
          message: "Could not reach the Genie space. Check workspace access.",
        }),
      });
    const sign = (id: string) =>
      createHmac("sha256", key)
        .update(JSON.stringify([subject, id]))
        .digest("base64url");
    return {
      client: GenieChat.make({ spaceId: config.spaceId, request }),
      sign,
    };
  });
  const submit = (input: {
    question: string;
    continuation: string | null;
    filters: Schema.JsonObject;
    context: Schema.JsonObject;
  }) =>
    Effect.gen(function* () {
      const { client, sign } = yield* forRequest;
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
      const { client, sign } = yield* forRequest;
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
          a.kind === "query"
            ? [
                {
                  columns: a.columns.map((c) => c.name),
                  rows: a.rows.slice(0, 100),
                  truncated:
                    a.truncated === true ||
                    a.rows.length > 100 ||
                    a.nextChunkIndex != null ||
                    (a.totalRowCount ?? 0) > a.rows.length,
                },
              ]
            : [],
        ),
      };
    });
  const ask = (input: Parameters<typeof submit>[0]) =>
    submit(input).pipe(Effect.flatMap(resume));
  return Object.assign(ask, { submit, resume });
}
