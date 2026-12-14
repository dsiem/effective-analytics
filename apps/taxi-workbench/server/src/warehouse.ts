import { Context, Effect, Layer, Option } from "effect";
import { DatabricksClient } from "@effective-analytics/databricks-sql";
import {
  makeQueries,
  warehouse,
} from "@effective-analytics/databricks-sql/warehouse";
import { unavailable } from "./errors.js";
import { Settings } from "./settings.js";

const makeWarehouse = Effect.gen(function* () {
  const { host, warehouseId, warehouseConcurrency, appName } = yield* Settings;
  if (!host || !warehouseId) return Option.none();
  const sql = yield* DatabricksClient.DatabricksClient.pipe(
    Effect.provide(
      warehouse({
        warehouseId,
        queryTimeout: "90 seconds",
        allowDatabricksStorageProxy: !!appName,
      }),
    ),
    Effect.tapError(() =>
      Effect.logError("Invalid SQL client configuration", {
        workspaceHost: host,
      }),
    ),
    Effect.mapError((cause) =>
      unavailable("warehouse", "Invalid SQL warehouse configuration.", cause),
    ),
  );

  return Option.some({ sql, queries: makeQueries(warehouseConcurrency) });
});

export class Warehouse extends Context.Service<
  Warehouse,
  Effect.Success<typeof makeWarehouse>
>()("app/Warehouse") {
  static readonly layer = Layer.effect(this, makeWarehouse);
}
