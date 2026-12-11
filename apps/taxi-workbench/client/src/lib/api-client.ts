import { Context, type Duration, Effect, Layer } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { AppApi } from "@effective-analytics/taxi-contracts/api";

const makeClient = Effect.gen(function* () {
  const httpClient = HttpClient.withScope(yield* HttpClient.HttpClient);
  return yield* HttpApiClient.makeWith(AppApi, { httpClient });
}).pipe(Effect.provide(FetchHttpClient.layer));

// One typed transport per runtime; each command scopes its response body.
export class ApiClient extends Context.Service<
  ApiClient,
  Effect.Success<typeof makeClient>
>()("taxi/ApiClient") {
  static readonly layer = Layer.effect(this, makeClient);
}
const requestsFor =
  (client: ApiClient["Service"]) =>
  <A, E, R>(
    run: (client: ApiClient["Service"]) => Effect.Effect<A, E, R>,
    timeout: Duration.Input = "2 minutes",
  ) =>
    run(client).pipe(Effect.timeout(timeout));

export const clientRequests = Effect.map(ApiClient, requestsFor);
export const request = <A, E, R>(
  run: (client: ApiClient["Service"]) => Effect.Effect<A, E, R>,
  timeout?: Duration.Input,
) => Effect.flatMap(clientRequests, (request) => request(run, timeout));
