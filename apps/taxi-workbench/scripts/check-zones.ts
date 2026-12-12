import assert from "node:assert/strict";
import { Effect, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { sparkCapabilities } from "@effective-analytics/query";
import * as Databricks from "@effective-analytics/query/databricks";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import { Settings } from "../server/src/settings.js";
import { Warehouse } from "../server/src/warehouse.js";
import { Workspace } from "../server/src/workspace.js";
import { makeTaxiSnapshot } from "../server/src/taxi/snapshot.js";
import { makeOverview } from "../server/src/taxi/overview.js";
import { snapshotZones, zoneInput } from "./zones.js";

const services = Warehouse.layer.pipe(
  Layer.provideMerge(Workspace.layer),
  Layer.provideMerge(Settings.layer),
  Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
);

const check = Effect.gen(function* () {
  const args = process.argv.slice(2);
  const filters = yield* Effect.forEach(args.length ? args : [""], (query) =>
    Schema.decodeUnknownEffect(Filters, { onExcessProperty: "error" })(
      Object.fromEntries(new URLSearchParams(query)),
    ),
  );
  const warehouse = yield* Warehouse;
  const { tripSnapshotTable } = yield* Settings;
  const taxi = makeTaxiSnapshot(warehouse, tripSnapshotTable);
  const { run, sql, location } = yield* taxi;
  const compute = Databricks.make(sql, {
    dialect: "spark",
    id: "taxi",
    access: "read-only",
    capabilities: sparkCapabilities,
    domains: [{ domain: "taxi", database: location.catalog }],
  });
  const plan = yield* run(compute.plan(snapshotZones(location)));
  const { overview } = yield* makeOverview(taxi);
  for (const filter of filters) {
    const result = yield* run(compute.execute(plan, zoneInput(filter)));
    const { zones } = yield* overview(filter);
    const expected = new Map(zones.map((row) => [row.zip, row]));
    assert.equal(result.length, expected.size);
    for (const row of result) {
      const zip = row.zip ?? "Unknown";
      const reference = expected.get(zip);
      assert.ok(reference, "Unexpected ZIP");
      assert.equal(row.trips, BigInt(reference.trips));
      for (const field of ["revenue", "avg_fare"] as const) {
        assert.ok(
          Math.abs((row[field] ?? 0) - reference[field]) <=
            1e-9 * Math.max(1, Math.abs(reference[field])),
          `Different ${field}`,
        );
      }
      expected.delete(zip);
    }
    yield* Effect.logInfo(
      `Verified ${result.length} ZIP groups against the taxi overview`,
    );
  }
});
await Effect.runPromise(check.pipe(Effect.provide(services)));
