# Typed reports on a Databricks warehouse

## Usage

```ts
import { Effect } from "effect";
import * as Databricks from "@effective-analytics/query/databricks";

const compute = Databricks.make(sql, target);
const read = Effect.gen(function* () {
  const plan = yield* compute.plan(report);
  return yield* compute.execute(plan, filters);
});
```

The caller supplies the existing Databricks client and a Spark target. The
result is a Spark compute whose failures include the original SQL errors.
Keep plans with their compute instance and replan after a schema change.

## Design

- `make<T>(client: DatabricksClient, target: SparkTarget & { id: T }): Spark.Compute<T, SqlError>`
  binds the positional parameters of generated SQL to the REST client and
  normalizes inline cells according to the planned field before schema decoding.
- Spark planning owns SQL, parameter order, catalog checks and result types.
  Native Spark executors receive named arguments. Both paths use the same
  numbered markers for metadata and reports.
- The Taxi pilot binds a single ZIP report to fixtures or the configured trip
  snapshot. Compare counts exactly and floating-point fare measures with
  tolerance, ignoring ordering among ties. Preserve nullable pickup ZIPs,
  inclusive calendar dates and leading zeros.

## Synthesis decision

A second named execution API in the warehouse client would duplicate the
existing positional binder. Use the planner's ordered values directly.
Converting every numeric-looking string would corrupt ZIPs and exact decimals.
Keep conversion specific to the REST adapter. The live comparison is opt-in
because it scans warehouse data and adds a catalog request. Keep the existing
dashboard, H3, cursor and Arrow paths unchanged until parity has been verified.

## Verification and limits

The [pilot](../apps/taxi-workbench/scripts/check-zones.ts) accepts the same
filter names as the overview. Each argument is one query string. A missing
filter binds SQL null. The report extracts the date from a local pickup
timestamp, so an inclusive upper date covers the final microsecond of that day.
A missing ZIP maps to the dashboard's `Unknown` label during comparison.
For revenue and average fare the absolute tolerance is
`1e-9 * max(1, abs(reference))` to allow for floating-point summation order.
The comparisons assume a stable snapshot across statements.

The optional package entry point uses inline JSON. The query package has no
runtime dependency on a second Databricks driver. The existing Spark executor
still receives a named map, including `p1` for the table metadata lookup.
The pilot leaves the deployed dashboard on its existing SQL path.
