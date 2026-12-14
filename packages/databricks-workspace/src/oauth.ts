import { Clock, Effect, Redacted, Schema, SynchronizedRef } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { ConnectionError, SqlError, UnknownError } from "effect/sql/SqlError";
import {
  withTransport,
  httpFailure,
  WorkspaceOrigin,
  Identifier,
  timeout,
} from "./http.js";

const invalid = (message: string) =>
  new SqlError({
    reason: new UnknownError({
      cause: undefined,
      message,
      operation: "authenticate",
    }),
  });

export interface ClientCredentialsConfig {
  readonly host: string;
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted<string>;
  /** Defaults to sql. Shared workspace services may request all-apis. */
  readonly scope?: string;
  readonly fetch?: typeof globalThis.fetch;
}

const TokenResponse = Schema.Struct({
  access_token: Schema.NonEmptyString,
  token_type: Schema.Literal("Bearer"),
  expires_in: Schema.Number.check(Schema.isGreaterThan(0), Schema.isFinite()),
});

interface CachedToken {
  readonly token: Redacted.Redacted<string>;
  readonly refreshAt: number;
}

const OAuthIdentity = Schema.Struct({
  host: WorkspaceOrigin,
  clientId: Identifier,
});

const requestToken = (options: ClientCredentialsConfig) =>
  Effect.gen(function* () {
    const { host, clientId } = yield* Schema.decodeEffect(OAuthIdentity)(
      options,
    ).pipe(
      Effect.mapError(() => invalid("Invalid Databricks OAuth configuration")),
    );
    const request = HttpClientRequest.post(
      new URL("/oidc/v1/token", host),
    ).pipe(
      HttpClientRequest.basicAuth(clientId, options.clientSecret),
      HttpClientRequest.bodyUrlParams({
        grant_type: "client_credentials",
        scope: options.scope ?? "sql",
      }),
    );
    return yield* withTransport(
      Effect.gen(function* () {
        const client = HttpClient.filterStatusOk(
          HttpClient.withScope(yield* HttpClient.HttpClient),
        );
        const response = yield* client.execute(request);
        return yield* HttpClientResponse.schemaBodyJson(TokenResponse)(
          response,
        );
      }),
      options.fetch,
    ).pipe(
      Effect.mapError((error) => {
        if (error._tag === "SchemaError" || error.reason._tag === "DecodeError")
          return invalid("Invalid Databricks OAuth response");
        if (error.reason._tag === "StatusCodeError")
          return httpFailure(error.reason.response.status, "authenticate");
        return new SqlError({
          reason: new ConnectionError({
            cause: undefined,
            message: "Databricks OAuth connection failed",
            operation: "authenticate",
          }),
        });
      }),
      Effect.timeoutOrElse({
        duration: "30 seconds",
        orElse: () => Effect.fail(timeout("authenticate")),
      }),
    );
  });

/**
 * Workspace OAuth M2M provider. Tokens refresh before expiry; concurrent requests
 * share the refresh. Call once per identity and pass the effect as accessToken.
 */
export const clientCredentials = (
  options: ClientCredentialsConfig,
): Effect.Effect<Redacted.Redacted<string>, SqlError> => {
  const cache = SynchronizedRef.makeUnsafe<CachedToken | undefined>(undefined);
  return SynchronizedRef.modifyEffect(cache, (cached) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (cached && cached.refreshAt > now)
        return [cached.token, cached] as const;
      const response = yield* requestToken(options);
      const lifetime = response.expires_in * 1000;
      const token = Redacted.make(response.access_token);
      // Request latency must not extend the token's lifetime.
      const refreshAt = now + lifetime - Math.min(60_000, lifetime / 10);
      return [token, { token, refreshAt }] as const;
    }),
  );
};
