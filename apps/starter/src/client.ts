import { Context, Effect, Layer, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Command, Component, Query } from "effect/ui";
import { type AppRoute, payloadFor } from "./navigation.js";
import {
  Cancelled,
  withProgress,
} from "@effective-analytics/workbench-ui/query-progress";
import type { AsyncResult } from "effect/reactivity";
import { api, records, refreshHeader, type Input } from "./report.js";

export class ApiClient extends Context.Service<
  ApiClient,
  HttpApiClient.ForApi<typeof api>
>()("ApiClient") {
  static readonly layer = Layer.effect(this, HttpApiClient.make(api)).pipe(
    Layer.provide(FetchHttpClient.layer),
  );
}

export const reportError = Schema.Union([Schema.String, Cancelled]);
export const reportStream =
  (
    label: string,
    previous: Effect.Effect<
      AsyncResult.AsyncResult<unknown, unknown>,
      never,
      Query.Cache
    >,
  ) =>
  <A, E extends { readonly _tag: string }, R>(read: Effect.Effect<A, E, R>) =>
    previous.pipe(
      Effect.flatMap((state) =>
        state._tag === "Initial"
          ? read
          : read.pipe(
              Effect.provideService(FetchHttpClient.RequestInit, {
                headers: { [refreshHeader]: "1" },
              }),
            ),
      ),
      Effect.mapError((error) =>
        error._tag === "Forbidden"
          ? "Access denied. Check your sign-in, warehouse access and table grants."
          : "Could not load this report.",
      ),
      withProgress(label),
      Stream.fromEffect,
    );

// A one-result stream closes with the last watcher, including during a refresh.
export class ReportData extends Query.StreamService<ReportData>()(
  "ReportData",
  {
    args: { payload: records.contract.input },
    success: Schema.Struct({ rows: records.success, source: Schema.String }),
    error: reportError,
    idleTimeToLive: 0,
  },
) {
  static readonly layer = this.toLayer(({ payload }) =>
    Effect.gen(function* () {
      const { reports } = yield* ApiClient;
      const [rows, response] = yield* reports.records({
        payload,
        responseMode: "decoded-and-response",
      });
      const source =
        response.headers["x-report-source"] === "demo"
          ? "DuckDB · Synthetic data"
          : "Databricks · Viewer";
      return { rows, source };
    }).pipe(reportStream("records", ReportData.peek({ payload }))),
  );
}

function fromRoute<Q extends Query.Query.Any>(
  query: Q,
  args: (input: Input, route: AppRoute) => Query.Args<Q> | undefined,
) {
  return {
    query,
    args: ({ model }: { model: { route: AppRoute } }) => {
      const input = payloadFor(model.route);
      return input && args(input, model.route);
    },
    dropPrevious: true,
    restore: false,
  } as const;
}

export const queries = {
  report: fromRoute(ReportData, (payload, route) => {
    // @workflow
    if (route._tag === "Request" || route._tag === "Reviews") return undefined;
    // @end
    return { payload };
  }),
};

// Effect only refetches watched queries. Pages can disable a read with undefined args.
const services = [...new Set(Object.values(queries).map(({ query }) => query))];
export const queryLayers = services.map((service) => service.layer);
export const refresh = Command.make("RefreshReport", {}, () =>
  Effect.forEach(services, (service) => service.invalidate()).pipe(
    Effect.as(Component.noop),
  ),
);
