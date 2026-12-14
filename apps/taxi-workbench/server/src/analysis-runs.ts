import { Context, Effect, Layer, Schema } from "effect";
import {
  RouteReliabilityInput,
  RouteReliabilityReport,
} from "@effective-analytics/taxi-contracts/route-reliability";
import { job } from "@effective-analytics/databricks-jobs";
import type { JobRunId } from "@effective-analytics/databricks-jobs/contracts";
import { JobReportPending, unavailable } from "./errors.js";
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
  const { analysisJobId, analysisResultsTable } = yield* Settings;
  const warehouse = yield* Warehouse;
  const runs = yield* job({ jobId: analysisJobId || null, parameters });
  const readReport = warehouseJsonReport({
    warehouse,
    tableName: analysisResultsTable,
    report: RouteReliabilityReport,
  });
  const result = Effect.fn("analysisRuns.result")(function* (id: JobRunId) {
    const run = yield* runs.get(id);
    if (run.state !== "succeeded")
      return yield* new JobReportPending({
        message: "The report is available after the run succeeds.",
      });
    return yield* readReport(run.id).pipe(
      Effect.flatMap(
        Effect.fromOption(() =>
          unavailable(
            "jobs",
            "The completed report is missing. Check the job's results table.",
          ),
        ),
      ),
    );
  });
  return { ...runs, result };
});

export class AnalysisRuns extends Context.Service<
  AnalysisRuns,
  Effect.Success<typeof makeAnalysisRuns>
>()("app/AnalysisRuns") {
  static readonly layer = Layer.effect(this, makeAnalysisRuns);
}
