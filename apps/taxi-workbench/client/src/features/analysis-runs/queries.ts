import { Command, Component, Query } from "effect/ui";
import * as RunLifecycle from "@effective-analytics/workbench-ui/run-lifecycle";
import { Effect, Result, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  JobRunId,
  JobRunSummary,
} from "@effective-analytics/databricks-jobs/contracts";
import {
  RouteReliabilityRunDetails,
  RouteReliabilityReport,
} from "@effective-analytics/taxi-contracts/route-reliability";
import { clientRequests, request } from "../../lib/api-client";
import { failure } from "../../lib/command-result";
import {
  AccessDenied,
  Notice,
  accessObservation,
} from "../../lib/request-state";

const History = Schema.Result(Schema.Array(JobRunSummary), AccessDenied);
export type HistoryRead = AsyncResult.AsyncResult<typeof History.Type, string>;

export class RunHistory extends Query.Service<RunHistory>()(
  "AnalysisRunHistory",
  {
    success: History,
    error: Schema.String,
    staleTime: 0,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      clientRequests,
      (request) => () =>
        request((client) => client.analysisRuns.list()).pipe(
          Effect.scoped,
          Effect.mapError(failure),
          accessObservation,
        ),
    ),
  );
}

const Status = Schema.Result(RouteReliabilityRunDetails, AccessDenied);
export type RunStatusRead = AsyncResult.AsyncResult<typeof Status.Type, string>;

export const runLifecycle = RunLifecycle.make({
  name: "AnalysisRun",
  id: JobRunId,
  status: Status,
  statusError: Schema.String,
  report: RouteReliabilityReport,
  reportError: Notice,
  loadStatus: (id) =>
    request((client) => client.analysisRuns.get({ params: { id } })).pipe(
      Effect.mapError(failure),
      accessObservation,
    ),
  loadReport: (id) =>
    request((client) => client.analysisRuns.result({ params: { id } })).pipe(
      Effect.mapError(failure),
    ),
  phase: (observation) => {
    if (Result.isFailure(observation)) return { _tag: "Terminal" };
    switch (observation.success.state) {
      case "queued":
      case "running":
        return { _tag: "Pending", pollAfter: "3 seconds" };
      case "succeeded":
        return { _tag: "Ready" };
      case "failed":
      case "canceled":
      case "unknown":
        return { _tag: "Terminal" };
    }
  },
});

export const RefreshHistory = Command.make("RefreshAnalysisHistory", {}, () =>
  RunHistory.invalidate().pipe(Effect.as(Component.noop)),
);
