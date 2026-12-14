import {
  WorkspaceOrigin,
  Identifier,
  withTransport,
} from "@effective-analytics/databricks-workspace/http";
import { Duration, Effect, Option, Schedule, Schema, Stream } from "effect";
import { HttpClient, HttpClientError, HttpClientRequest } from "effect/http";
import { ConnectionError, SqlError } from "effect/sql/SqlError";
import type { DatabricksClientConfig } from "../DatabricksClient.js";
import {
  type ExternalLink,
  afterSubmission,
  authenticationFailure,
  failure,
  httpFailure,
  timeout,
  decodeStorageUrl,
} from "./protocol.js";

const WarehouseConfig = Schema.Struct({
  host: WorkspaceOrigin,
  warehouseId: Identifier,
  byteLimit: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
});

const invalidConfig = () =>
  failure("Invalid Databricks client configuration", "configure");

const durationMillis = (input: Duration.Input) =>
  Duration.fromInput(input).pipe(
    Option.map(Duration.toMillis),
    Option.filter((millis) => Number.isFinite(millis) && millis > 0),
    Effect.fromOption(invalidConfig),
  );

export const makeTransport = (options: DatabricksClientConfig) =>
  Effect.gen(function* () {
    const { host, warehouseId, byteLimit } = yield* Schema.decodeEffect(
      WarehouseConfig,
    )(options).pipe(Effect.mapError(invalidConfig));
    const config = {
      host: host.origin,
      warehouseId,
      byteLimit,
      poll: yield* durationMillis(options.pollInterval ?? "250 millis"),
      query: yield* durationMillis(options.queryTimeout ?? "2 minutes"),
      request: yield* durationMillis(options.requestTimeout ?? "30 seconds"),
    };
    const withQueryTimeout = <A, E, R>(consumer: Effect.Effect<A, E, R>) =>
      consumer.pipe(
        Effect.timeoutOrElse({
          duration: config.query,
          orElse: () => Effect.fail(afterSubmission(timeout("query"))),
        }),
      );

    const requestJson = (
      path: string,
      operation: "submit" | "poll" | "metadata" | "cancel",
      body?: unknown,
    ) => {
      const read = operation === "poll" || operation === "metadata";
      const request = Effect.gen(function* () {
        const token = yield* options.accessToken.pipe(
          Effect.mapError(authenticationFailure),
        );
        return yield* withTransport(
          Effect.gen(function* () {
            const client = HttpClient.filterStatusOk(
              HttpClient.withScope(yield* HttpClient.HttpClient),
            );
            const request = HttpClientRequest.make(read ? "GET" : "POST")(
              `${config.host}${path}`,
            ).pipe(HttpClientRequest.bearerToken(token));
            const response = yield* client.execute(
              body === undefined
                ? request
                : yield* HttpClientRequest.bodyJson(request, body),
            );
            return yield* response.json;
          }),
          options.fetch,
          options.workspaceHttpClient,
        ).pipe(
          Effect.mapError((cause) => {
            if (cause instanceof SqlError) return cause;
            // Map the reason only. Raw HTTP errors contain credentials and bodies.
            const reason = HttpClientError.isHttpClientError(cause)
              ? cause.reason
              : undefined;
            if (reason?._tag === "DecodeError")
              return failure("Invalid Databricks API response", operation);
            const status =
              reason?._tag === "StatusCodeError"
                ? reason.response.status
                : undefined;
            const error =
              status === undefined
                ? new SqlError({
                    reason: new ConnectionError({
                      cause: undefined,
                      message: "Databricks workspace request failed",
                      operation,
                    }),
                  })
                : httpFailure(status, operation);
            return operation === "submit" && status !== 429
              ? afterSubmission(error)
              : error;
          }),
        );
      }).pipe(
        Effect.timeoutOrElse({
          duration: config.request,
          orElse: () => Effect.fail(afterSubmission(timeout(operation))),
        }),
      );
      // A lost submission response is ambiguous: never automatically replay SQL.
      return read
        ? request.pipe(
            Effect.retry({
              while: (error) => error.reason._tag === "ConnectionError",
              times: 2,
              schedule: Schedule.exponential("100 millis"),
            }),
            Effect.mapError(afterSubmission),
          )
        : request;
    };

    const download = (link: ExternalLink, maxBytes?: number) =>
      Effect.gen(function* () {
        const safeUrl = yield* decodeStorageUrl(
          link.external_link,
          options.allowDatabricksStorageProxy,
        ).pipe(
          Effect.mapError(() =>
            failure("Invalid Arrow download URL", "download"),
          ),
        );
        return yield* withTransport(
          Effect.gen(function* () {
            // Fresh request: signed storage URLs never inherit workspace headers.
            const client = HttpClient.withScope(yield* HttpClient.HttpClient);
            const response = yield* client.get(safeUrl, {
              headers: link.http_headers,
            });
            if (response.status < 200 || response.status >= 300)
              return { status: response.status, bytes: new Uint8Array() };
            if (maxBytes === undefined)
              return {
                status: response.status,
                bytes: new Uint8Array(yield* response.arrayBuffer),
              };
            const parts: Uint8Array[] = [];
            let size = 0;
            yield* Stream.runForEach(response.stream, (part) =>
              Effect.gen(function* () {
                size += part.byteLength;
                if (size > maxBytes)
                  return yield* failure(
                    "Arrow result exceeds the byte limit",
                    "download",
                  );
                parts.push(part);
              }),
            );
            const bytes = new Uint8Array(size);
            let offset = 0;
            for (const part of parts) {
              bytes.set(part, offset);
              offset += part.byteLength;
            }
            return {
              status: response.status,
              bytes,
            };
          }).pipe(
            // Signed URLs and link-specific headers can both contain credentials.
            Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
          ),
          options.fetch,
        ).pipe(
          Effect.mapError((error) =>
            error instanceof SqlError
              ? error
              : failure("Arrow download failed", "download"),
          ),
        );
      }).pipe(
        Effect.timeoutOrElse({
          duration: config.request,
          orElse: () => Effect.fail(afterSubmission(timeout("download"))),
        }),
      );

    return { config, requestJson, download, withQueryTimeout };
  });
