import { Cache, type Duration, Effect, Exit, Option } from "effect";
import { dataset } from "@dsiem/workbench-core";
import type { Filters } from "@dsiem/taxi-contracts/filters";
import type { AuthMode } from "../databricks-auth.js";
import { unavailable } from "../errors.js";
import type { Warehouse } from "../warehouse.js";

export const taxiQueryUnavailable = (cause?: unknown) =>
  unavailable(
    "warehouse",
    "The NYC taxi query failed. Check warehouse access and SELECT permission on the configured trip snapshot.",
    cause,
  );

const connect = (
  warehouse: ReturnType<typeof Warehouse.Service>,
  tripSnapshotTable: string,
) => {
  const [catalog, schema, table] = tripSnapshotTable.split(".");
  if (Option.isNone(warehouse) || !catalog || !schema || !table)
    return Effect.fail(
      unavailable(
        "warehouse",
        "Set DATABRICKS_WAREHOUSE_ID and TRIP_SNAPSHOT_TABLE to connect the NYC taxi dataset.",
      ),
    );

  const { sql, queries } = warehouse.value;
  // Databricks can parse WHERE (predicate) as a column alias list on an unaliased table.
  const snapshot = sql`${sql(catalog)}.${sql(schema)}.${sql(table)} AS snapshot`;
  const source = dataset(sql, {
    table: snapshot,
    predicates: ({ from, to, zip }: Filters) => [
      from !== undefined &&
        sql`tpep_pickup_datetime >= CAST(${from} AS TIMESTAMP)`,
      to !== undefined &&
        sql`tpep_pickup_datetime < CAST(${to} AS TIMESTAMP) + INTERVAL 1 DAY`,
      zip !== undefined && sql`CAST(pickup_zip AS STRING) = ${zip}`,
    ],
  });
  return Effect.succeed({
    sql,
    source,
    ...queries({
      deniedMessage:
        "These trips are under lock. You need permission to read trip data.",
      unavailable: taxiQueryUnavailable,
    }),
  });
};

export const makeTaxiSnapshot = (
  warehouse: typeof Warehouse.Service,
  table: string,
  auth: AuthMode,
) => ({
  auth,
  connection: connect(warehouse(auth), table),
});

export const cacheAppQuery = <K, A, E>(
  auth: AuthMode,
  lookup: (key: K) => Effect.Effect<A, E>,
  options: { capacity: number; timeToLive: Duration.Input },
) =>
  auth === "user"
    ? Effect.succeed(lookup)
    : Cache.makeWith(lookup, {
        capacity: options.capacity,
        timeToLive: (exit) => (Exit.isSuccess(exit) ? options.timeToLive : 0),
      }).pipe(Effect.map((cache) => (key: K) => Cache.get(cache, key)));

export type TaxiSnapshot = ReturnType<typeof makeTaxiSnapshot>;
