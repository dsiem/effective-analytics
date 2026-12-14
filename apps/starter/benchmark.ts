import { Config, Effect } from "effect";
import { Q } from "@effective-analytics/query";
import { table } from "./src/data.js";
import { observeRead } from "@effective-analytics/databricks-sql/warehouse";
import { makeWarehouse } from "./src/read.js";
import { initial, preview, records } from "./src/report.js";

const benchmark = Effect.gen(function* () {
  if (!table) return yield* Effect.fail("Generate an app with --table first.");
  const profile = yield* Config.NonEmptyString("DATABRICKS_CONFIG_PROFILE");
  const { session, state, run } = yield* makeWarehouse(table);
  const read = run(({ run, provider }) =>
    run(Q.provide(preview, provider), initial),
  );
  yield* Effect.forEach([1, 2], (attempt) =>
    Effect.gen(function* () {
      const before = yield* state;
      const requestId = crypto.randomUUID();
      const rows = yield* observeRead(read, {
        report: records.endpoint.identifier,
        requestId,
      });
      yield* Effect.logInfo("Benchmark sample", {
        requestId,
        attempt,
        warehouseBefore: before,
        rows: rows.length,
      });
    }),
  ).pipe(Effect.provide(session.asApp({ profile })));
});

await Effect.runPromise(
  benchmark.pipe(
    Effect.catch((error) => {
      process.exitCode = 1;
      return Effect.logError(
        typeof error === "string"
          ? error
          : "Benchmark failed. Check the CLI profile, workspace, warehouse configuration and table grants.",
      );
    }),
  ),
);
