import { Effect, Schema, type Scope } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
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

export const endpoint = (allowHttp: (url: URL) => boolean = () => false) =>
  Schema.URLFromString.check(
    Schema.makeFilter((url) => {
      if (url.username || url.password || url.hash) return false;
      if (url.protocol === "https:") return true;
      if (url.protocol !== "http:") return false;
      return (
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
        allowHttp(url)
      );
    }),
  );

export const Identifier = Schema.String.check(Schema.isPattern(/\S/));

export const WorkspaceOrigin = endpoint().check(
  Schema.makeFilter((url) => url.pathname === "/" && !url.search),
);
