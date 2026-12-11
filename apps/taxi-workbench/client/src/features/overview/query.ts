import { Command, Component, Query } from "effect/ui";
import { Effect } from "effect";
import type { AsyncResult } from "effect/reactivity";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import { Overview } from "@effective-analytics/taxi-contracts/overview";
import { clientRequests } from "../../lib/api-client";
import { failure } from "../../lib/command-result";
import { Notice } from "../../lib/request-state";

export class TripOverview extends Query.Service<TripOverview>()(
  "TripOverview",
  {
    args: { filters: Filters },
    success: Overview,
    error: Notice,
    staleTime: 0,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      clientRequests,
      (request) =>
        ({ filters }) =>
          request((client) =>
            client.analytics.overview({ query: filters }),
          ).pipe(Effect.scoped, Effect.mapError(failure)),
    ),
  );
}
export type OverviewResult = AsyncResult.AsyncResult<Overview, Notice>;

export const RefreshOverview = Command.make(
  "RefreshOverview",
  { args: { filters: Filters } },
  ({ filters }) =>
    TripOverview.invalidate({ filters }).pipe(Effect.as(Component.noop)),
);
