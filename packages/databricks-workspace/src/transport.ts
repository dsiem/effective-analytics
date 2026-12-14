import { Effect, Schema, Scope, Stream } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
} from "effect/http";
import { scopedFetchBody } from "./fetch-body.js";
import {
  OperationTimeout,
  type WorkspaceRequestError,
  UpstreamError,
  unavailable,
} from "./errors.js";
import type { AccessToken } from "./credentials.js";

const hasErrorCode = Schema.is(
  Schema.Struct({
    error_code: Schema.String.check(Schema.isPattern(/^[A-Z][A-Z0-9_]{0,63}$/)),
  }),
);

type ReadEventStream<A, E, R> = (
  body: Stream.Stream<Uint8Array, WorkspaceRequestError>,
) => Effect.Effect<A, E, R>;

export const transport = (
  host: string,
  accessToken: AccessToken,
  client: HttpClient.HttpClient,
) => {
  const requestFailure = (cause: unknown) =>
    unavailable(
      "workspace",
      "The Databricks request could not be completed.",
      cause,
    );
  const withResponse = <A, E, R>(
    path: string,
    method: "GET" | "POST",
    body: unknown,
    read: (
      response: HttpClientResponse.HttpClientResponse,
      scope: Scope.Closeable,
    ) => Effect.Effect<A, E, R>,
    accept?: "text/event-stream",
  ) =>
    Effect.gen(function* () {
      if (!host || !/^\/(?!\/)[^\\#\s]*$/u.test(path))
        return yield* unavailable(
          "workspace",
          "Expected a configured workspace and a relative API path.",
        );
      const token = yield* accessToken.pipe(
        Effect.mapError((error) =>
          error._tag === "OAuthError"
            ? unavailable(
                "auth",
                "Databricks OAuth token request failed.",
                error,
              )
            : error,
        ),
      );
      return yield* Effect.gen(function* () {
        const scope = yield* Scope.fork(yield* Scope.Scope);
        const jsonRequest = HttpClientRequest.make(method)(
          `${host}${path}`,
        ).pipe(
          HttpClientRequest.bearerToken(token),
          HttpClientRequest.setHeader("Content-Type", "application/json"),
        );
        const request = accept
          ? HttpClientRequest.setHeader(jsonRequest, "Accept", accept)
          : jsonRequest;
        const response = yield* (
          body === undefined
            ? Effect.succeed(request)
            : HttpClientRequest.bodyJson(request, body)
        ).pipe(
          Effect.flatMap((request) =>
            HttpClient.withScope(client)
              .execute(request)
              .pipe(Scope.provide(scope)),
          ),
          Effect.mapError(requestFailure),
        );
        if (response.status < 200 || response.status >= 300) {
          const upstreamCode =
            response.status === 404 && accept === "text/event-stream"
              ? yield* response.json.pipe(
                  Effect.map((body) =>
                    hasErrorCode(body) ? body.error_code : undefined,
                  ),
                  Effect.orElseSucceed(() => undefined),
                )
              : undefined;
          return yield* new UpstreamError({
            service: "workspace",
            upstreamStatus: response.status,
            ...(upstreamCode === undefined ? {} : { upstreamCode }),
            message: `Databricks returned HTTP ${response.status}. Check resource permissions and configuration.`,
          });
        }
        return yield* read(response, scope);
      }).pipe(
        Effect.scoped,
        Effect.provideService(FetchHttpClient.RequestInit, {
          redirect: "error",
          credentials: "omit",
        }),
      );
    }).pipe(
      Effect.timeoutOrElse({
        duration: "30 seconds",
        orElse: () =>
          Effect.fail(
            new OperationTimeout({
              service: "workspace",
              message: "Databricks request timed out.",
            }),
          ),
      }),
    );
  const request = (
    path: string,
    method: "GET" | "POST" = "GET",
    body?: unknown,
  ): Effect.Effect<unknown, WorkspaceRequestError> =>
    withResponse(path, method, body, (response) =>
      Effect.mapError(response.json, requestFailure),
    );
  const requestEvents = <A, E, R>(
    path: string,
    body: unknown,
    read: ReadEventStream<A, E, R>,
  ): Effect.Effect<A, WorkspaceRequestError | E, R> =>
    withResponse(
      path,
      "POST",
      body,
      (response, scope) =>
        read(Stream.mapError(scopedFetchBody(response, scope), requestFailure)),
      "text/event-stream",
    );

  return { request, requestEvents };
};
