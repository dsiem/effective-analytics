import { Context, Effect, Layer, Schema } from "effect";
import {
  RouteReliabilityInput,
  RouteReliabilityReport,
} from "@dsiem/taxi-contracts/route-reliability";
import { bindJob } from "@dsiem/workbench-core/jobs";
import { currentDatabricksUser } from "./databricks-auth.js";
import { Workspace, workspaceFor } from "./workspace.js";
import { warehouseJsonReport } from "./jobs/sql-json-report.js";
import { Settings } from "./settings.js";
import { Warehouse } from "./warehouse.js";

const parameters = Schema.Struct({
  ...RouteReliabilityInput.fields,
  minimumTrips: Schema.NumberFromString.pipe(
    Schema.decodeTo(RouteReliabilityInput.fields.minimumTrips),
  ),
}).pipe(
  Schema.encodeKeys({
    baselineWeek: "baseline_week",
    comparisonWeek: "comparison_week",
    minimumTrips: "minimum_trips",
  }),
);

const makeAnalysisRuns = Effect.gen(function* () {
  const { auth, analysisJobId, analysisResultsTable } = yield* Settings;
  const warehouse = yield* Warehouse;
  const job = bindJob(
    {
      request: workspaceFor(auth.analysisJob, yield* Workspace).request,
      statusOf: (error) =>
        error._tag === "UpstreamError" ? error.upstreamStatus : undefined,
    },
    {
      jobId: analysisJobId || null,
      parameters,
      readReport: warehouseJsonReport({
        warehouse: warehouse(auth.analysisReport),
        tableName: analysisResultsTable,
        report: RouteReliabilityReport,
      }),
    },
  );
  if (auth.analysisJob === "app") return job;
  return {
    ...job,
    submit: (
      submission: Parameters<typeof job.submit>[0],
      requestedBy: string | null,
    ) =>
      currentDatabricksUser.pipe(
        Effect.flatMap(({ id }) =>
          job.submit(
            {
              ...submission,
              requestId: JSON.stringify([id, submission.requestId]),
            },
            requestedBy,
          ),
        ),
      ),
  };
});

export class AnalysisRuns extends Context.Service<
  AnalysisRuns,
  Effect.Success<typeof makeAnalysisRuns>
>()("app/AnalysisRuns") {
  static readonly layer = Layer.effect(this, makeAnalysisRuns);
}
