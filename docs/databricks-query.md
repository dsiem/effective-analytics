# Typed reports on a Databricks warehouse

Use the [Databricks adapter](../packages/query/src/databricks.ts) for read-only
reports that fit in inline JSON. The app supplies an existing SQL warehouse
client and a Spark target. The target maps logical domains to catalogs.

```ts
import { Effect } from "effect";
import * as Databricks from "@effective-analytics/query/databricks";

const compute = Databricks.make(sql, target);
const prepare = compute.planTogether((plan) =>
  Effect.all({ summary: plan(reports.summary), zones: plan(reports.zones) }),
);
const read = Effect.gen(function* () {
  const plans = yield* prepare;
  return yield* Effect.all({
    summary: compute.exactlyOne(plans.summary, input),
    zones: compute.execute(plans.zones, input),
  });
});
```

For a single report, use `compute.plan(report)`. Within one execution of
`planTogether`, reports share a catalog lookup per physical table. The planner
checks each declaration separately. Reuse plans with the compute that created
them and replan to pick up schema changes.

The Spark planner supplies SQL, parameter order and result types. The REST
adapter passes ordered values to the warehouse client and converts each cell
according to its planned type. ZIP codes retain leading zeros and exact
decimals retain precision. Native Spark executors still receive named arguments.

## Two applications

[Taxi Workbench](../apps/taxi-workbench/server/src/taxi/reports.ts) defines
summary, daily, hourly and ZIP reports over one filtered trip relation. Dates
include the entire final day. Missing ZIPs display as `Unknown`. Duration uses
whole elapsed seconds divided by 60, matching the original SQL.

The [server](../apps/taxi-workbench/server/src/taxi/overview.ts) keeps successful
plans for five minutes and responses for one minute. Failures are immediately
retryable. A new set of plans adds one catalog statement to the four report
statements. At most three reports run concurrently, under the existing
warehouse admission and timeout controls. Dataset metadata, patterns, spatial
queries and paginated trip reads continue to use their existing paths.

[Order Insights](../apps/order-insights/README.md) binds a single order report
to synthetic DuckDB rows locally or to `samples.tpch.orders` on a warehouse.
It plans once at startup. Restart it after a schema change. Its deployment
is independent of Taxi Workbench.

## Measuring the overview

Run the [benchmark](../apps/taxi-workbench/README.md#benchmark-the-typed-overview)
against a stable snapshot. It compares the app with the
[previous SQL](../apps/taxi-workbench/scripts/reference-overview.ts), alternates
which version runs first, and creates fresh overview instances each round.
Distinct filters avoid the app's response cache. Warehouse caches remain enabled.
With `--history`, the script fetches statement metrics after timing.

The comparison ignores the request timestamp and matches ZIPs by key. Counts,
dates, hours and ZIPs must agree exactly. Floating-point measures may differ
by at most `1e-9 * max(1, abs(reference), abs(candidate))` because aggregation
order can change.

All four sections matched in ten paired runs on the development snapshot,
including an empty selection. The table shows median end-to-end times from
the two rounds of the four-filter command in the app README. Only the first
filter in each round includes planning.

| Filter                              | Original SQL | Typed reports |
| ----------------------------------- | -----------: | ------------: |
| January 8, 2016, fresh plans        |     1,748 ms |      2,302 ms |
| January 4 through February 20, 2016 |     1,698 ms |      1,575 ms |
| ZIP 10001                           |     1,478 ms |      1,494 ms |
| Full snapshot                       |     1,519 ms |      1,557 ms |

In the first round, both versions read 184,019,078 bytes across 16 files for
January 8 and pruned 40 files. For the wider range they read 714,736,746 and
721,041,704 bytes respectively across 56 files each. Cache hits differed for
the ZIP and full-snapshot requests. All report queries hit the result cache
in round two.

The sample shows a first-request cost and similar scan volumes for the two
date ranges. It is too small to establish a latency improvement. Statement
history reports bytes and execution times, but it cannot attribute the shared
warehouse bill to a request. To estimate spend, measure a representative
workload on an isolated warehouse and compare billed usage over equal windows.
