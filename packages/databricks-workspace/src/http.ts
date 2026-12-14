import { Effect, Schema, type Scope } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import {
  AuthenticationError,
  AuthorizationError,
  ConnectionError,
  SqlError,
  StatementTimeoutError,
  UnknownError,
} from "effect/sql/SqlError";
export { scopedFetchBody } from "./fetch-body.js";

// Scope the response body as well as the request. Closing the scope releases
// unread error bodies and aborts downloads interrupted after their headers arrive.
export const withTransport = <A, E>(
  effect: Effect.Effect<A, E, HttpClient.HttpClient | Scope.Scope>,
  fetch: typeof globalThis.fetch | undefined,
  workspaceClient?: HttpClient.HttpClient,
): Effect.Effect<A, E> => {
  const scoped = Effect.scoped(effect);
  const request = workspaceClient
    ? Effect.provideService(scoped, HttpClient.HttpClient, workspaceClient)
    : scoped.pipe(
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.Fetch, fetch ?? globalThis.fetch),
      );
  return Effect.provideService(request, FetchHttpClient.RequestInit, {
    credentials: "omit",
    redirect: "error",
  });
};

/** Permit HTTP only for local development and the opt-in managed storage proxy. */
export const endpoint = (allowStorageProxy: boolean) =>
  Schema.URLFromString.check(
    Schema.makeFilter((url) => {
      if (url.username || url.password || url.hash) return false;
      if (url.protocol === "https:") return true;
      if (url.protocol !== "http:") return false;
      return (
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
        (allowStorageProxy &&
          url.hostname === "storage-proxy.databricks.com" &&
          !url.port)
      );
    }),
  );

const secureEndpoint = endpoint(false);
export const Identifier = Schema.String.check(Schema.isPattern(/\S/));

export const WorkspaceOrigin = secureEndpoint.check(
  Schema.makeFilter((url) => url.pathname === "/" && !url.search),
);

export const timeout = (operation: string) =>
  new SqlError({
    reason: new StatementTimeoutError({
      cause: undefined,
      message: `Databricks ${operation} timed out`,
      operation,
    }),
  });

export const httpFailure = (status: number, operation: string) => {
  const props = {
    cause: undefined,
    message: `Databricks ${operation} returned HTTP ${status}`,
    operation,
  };
  return new SqlError({
    reason:
      status === 401
        ? new AuthenticationError(props)
        : status === 403
          ? new AuthorizationError(props)
          : status === 408 || status === 504
            ? new StatementTimeoutError(props)
            : status === 429 || status >= 500
              ? new ConnectionError(props)
              : new UnknownError(props),
  });
};
