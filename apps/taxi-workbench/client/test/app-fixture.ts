import { Effect, Layer } from "effect";
import { HttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { AppApi } from "@effective-analytics/taxi-contracts/api";
import { ApiClient } from "../src/lib/api-client";

export const apiLayer = Layer.effect(
  ApiClient,
  Effect.gen(function* () {
    const httpClient = HttpClient.withScope(yield* HttpClient.HttpClient);
    return yield* HttpApiClient.makeWith(AppApi, {
      httpClient,
      baseUrl: "http://fixture.test",
    });
  }),
);
