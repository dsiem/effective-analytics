import { Effect, Layer, Schema } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { AppApi } from "@effective-analytics/taxi-contracts/api";
import { ApiClient } from "../src/lib/api-client";

export const apiLayer = (fetch: typeof globalThis.fetch) =>
  Layer.effect(
    ApiClient,
    Effect.gen(function* () {
      const httpClient = HttpClient.withScope(yield* HttpClient.HttpClient);
      return yield* HttpApiClient.makeWith(AppApi, {
        httpClient,
        baseUrl: "http://fixture.test",
      });
    }),
  ).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
  );

export const commandArgs = (command?: {
  readonly _tag?: string;
  readonly args?: unknown;
}) =>
  Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(
    command?.args ?? {},
  );
