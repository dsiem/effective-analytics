import { Command, Component, Query } from "@effect/ui";
import { Effect, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  AnalysisRun,
  JobRunId,
  JobRunSummary,
  RouteReliabilityReport,
} from "@dsiem/taxi-contracts/analysis-runs";
import { clientRequests } from "../../lib/api-client";
import { failure } from "../../lib/command-result";
import { Notice } from "../../lib/request-state";

export class RunHistory extends Query.Service<RunHistory>()(
  "AnalysisRunHistory",
  {
    success: Schema.Array(JobRunSummary),
    error: Notice,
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
        ),
    ),
  );
}

type Detail = AsyncResult.AsyncResult<typeof AnalysisRun.Type, Notice>;
export function visibleRun(detail: Detail) {
  if (AsyncResult.isSuccess(detail)) return detail;
  if (
    AsyncResult.isFailure(detail) &&
    typeof Option.getOrUndefined(AsyncResult.error(detail)) === "string"
  )
    return Option.getOrUndefined(detail.previousSuccess);
  return undefined;
}

// A reopened run must recheck access even if a read from the last visit is still in flight.
const runVisit = { id: JobRunId, visit: Schema.Int };
export class RunStatus extends Query.Service<RunStatus>()("AnalysisRunStatus", {
  args: runVisit,
  success: AnalysisRun,
  error: Notice,
  staleTime: 0,
  idleTimeToLive: 0,
  refetchInterval: (result) => {
    const state = visibleRun(result)?.value.state;
    return state === "running" || state === "queued" ? "3 seconds" : undefined;
  },
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      clientRequests,
      (request) =>
        ({ id }) =>
          request((client) => client.analysisRuns.get({ params: { id } })).pipe(
            Effect.scoped,
            Effect.mapError(failure),
          ),
    ),
  );
}
export class RunReport extends Query.Service<RunReport>()("AnalysisRunReport", {
  args: runVisit,
  success: RouteReliabilityReport,
  error: Notice,
  staleTime: 0,
  idleTimeToLive: 0,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      clientRequests,
      (request) =>
        ({ id }) =>
          request((client) =>
            client.analysisRuns.result({ params: { id } }),
          ).pipe(Effect.scoped, Effect.mapError(failure)),
    ),
  );
}
export const RefreshHistory = Command.make("RefreshAnalysisHistory", {}, () =>
  RunHistory.invalidate().pipe(Effect.as(Component.noop)),
);
export const RetryStatus = Command.make(
  "RetryAnalysisStatus",
  { args: runVisit },
  (args) => RunStatus.invalidate(args).pipe(Effect.as(Component.noop)),
);
export const RetryReport = Command.make(
  "RetryAnalysisReport",
  { args: runVisit },
  (args) => RunReport.invalidate(args).pipe(Effect.as(Component.noop)),
);
