import { Command, Component, UiHttpApi, type Query } from "effect/ui";
import { Effect, Layer } from "effect";
import type { AsyncResult } from "effect/reactivity";
import { AppApi } from "@effective-analytics/taxi-contracts/api";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import { ApiClient, withUiRequestDeadline } from "../../lib/api-client";

export class TripOverview extends UiHttpApi.QueryService<TripOverview>()(
  "TripOverview",
  {
    api: AppApi,
    client: ApiClient,
    group: "analytics",
    endpoint: "overview",
    staleTime: 0,
  },
) {
  static override readonly layer = this.toLayer(
    withUiRequestDeadline(this),
  ).pipe(Layer.provide(super.layer));
}
export type OverviewResult = AsyncResult.AsyncResult<
  Query.Success<typeof TripOverview>,
  Query.Error<typeof TripOverview>
>;

export const RefreshOverview = Command.make(
  "RefreshOverview",
  { args: { filters: Filters } },
  ({ filters }) =>
    TripOverview.invalidate({ query: filters }).pipe(Effect.as(Component.noop)),
);
