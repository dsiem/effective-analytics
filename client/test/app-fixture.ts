import assert from "node:assert/strict";
import { Effect, Option } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Url } from "foldkit";
import { AppApi } from "@dsiem/analytics-shared/api";
import { init } from "../src/app/update";
import { ApiClient } from "../src/lib/api-client";

export const open = (path: string) =>
  init(Option.getOrThrow(Url.fromString(`http://localhost${path}`)));

export function runRequest(
  load: ReturnType<typeof init>,
  name: string,
  fetch: typeof globalThis.fetch,
) {
  const command = load.commands?.find((command) => command.name === name);
  assert.ok(command);
  return Effect.runPromise(
    command.effect.pipe(
      Effect.provideServiceEffect(
        ApiClient,
        Effect.gen(function* () {
          const httpClient = HttpClient.withScope(yield* HttpClient.HttpClient);
          return yield* HttpApiClient.makeWith(AppApi, {
            httpClient,
            baseUrl: "http://fixture.test",
          });
        }).pipe(Effect.provide(FetchHttpClient.layer)),
      ),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
    ),
  );
}
