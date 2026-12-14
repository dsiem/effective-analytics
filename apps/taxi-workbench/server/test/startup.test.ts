import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ConfigProvider,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
} from "effect";
import { endpoint, viewer } from "./lakebase-fixture.js";
import { FetchHttpClient, HttpServerRequest } from "effect/http";
import { Analytics } from "../src/taxi/analytics.js";
import { unavailable } from "../src/errors.js";
import { Genie } from "../src/genie/service.js";
import { TaxiCollaboration } from "../src/collaboration.js";
import { Settings } from "../src/settings.js";
import { Warehouse } from "../src/warehouse.js";
import { workspaceLayer, Workspace } from "../src/workspace.js";
import { warehouseFetch } from "./warehouse-fixture.js";

const config = Layer.succeed(
  ConfigProvider.ConfigProvider,
  ConfigProvider.fromEnvRecord({
    DATABRICKS_HOST: "https://workspace.invalid",
    GENIE_SPACE_ID: "fixture-space",
    DATABRICKS_WAREHOUSE_ID: "warehouse",
    TRIP_SNAPSHOT_TABLE: "test.snapshot.trips",
    TAXI_DATA_API_URL: endpoint,
  }),
);

test("Warehouse can read a different table without a trip snapshot", async () => {
  const statements: string[] = [];
  const fetch = warehouseFetch(async (statement) => {
    statements.push(statement);
    return [{ count: 3 }];
  });
  const services = Analytics.layer.pipe(
    Layer.provideMerge(Warehouse.layer),
    Layer.provideMerge(workspaceLayer),
    Layer.provide(Settings.layer),
    Layer.provide(
      Layer.succeed(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromEnvRecord({
          DATABRICKS_HOST: "https://workspace.invalid",
          DATABRICKS_TOKEN: "fixture",
          DATABRICKS_WAREHOUSE_ID: "warehouse",
        }),
      ),
    ),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      const analytics = yield* Analytics;
      const metadata = yield* Effect.result(analytics.metadata);
      assert.ok(
        metadata._tag === "Failure" &&
          metadata.failure._tag === "ServiceUnavailable",
      );
      assert.match(metadata.failure.message, /TRIP_SNAPSHOT_TABLE/);
      assert.deepEqual(statements, []);

      const warehouse = yield* Warehouse;
      assert.ok(Option.isSome(warehouse));
      const { sql, queries } = warehouse.value;
      const { read } = queries({
        deniedMessage: "Cannot read the test table.",
        unavailable: (cause) =>
          unavailable("warehouse", "Reading the test table failed.", cause),
      });
      const rows = yield* read(
        Schema.Struct({ count: Schema.NumberFromString }),
        sql`SELECT COUNT(*) AS count FROM ${sql("test")}.${sql("reports")}.${sql("results")}`,
      );
      assert.deepEqual(rows, [{ count: 3 }]);
      assert.deepEqual(statements, [
        "SELECT COUNT(*) AS count FROM `test`.`reports`.`results`",
      ]);
    }).pipe(
      Effect.provide(services),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
    ),
  );
});

test("a Data API outage leaves analytics available and the next request can recover", async () => {
  let calls = 0;
  const warehouse = warehouseFetch();
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(input, init);
    if (!req.url.startsWith(endpoint)) return warehouse(input, init);
    return ++calls === 1
      ? new Response(null, { status: 503 })
      : Response.json([]);
  };
  const services = Layer.mergeAll(
    Analytics.layer.pipe(Layer.provide(Warehouse.layer)),
    Genie.layer,
    TaxiCollaboration.layer(),
  ).pipe(
    Layer.provide(
      Layer.mock(Workspace, {
        host: "https://workspace.invalid",
        principal: "app",
        accessToken: Effect.succeed(Redacted.make("unused")),
        request: () => Effect.die("Unexpected app request"),
      }),
    ),
    Layer.provide(Settings.layer),
    Layer.provide(config),
  );
  await Effect.runPromise(
    Effect.gen(function* () {
      const analytics = yield* Analytics;
      const { filters } = yield* yield* TaxiCollaboration;
      assert.equal(calls, 0);
      assert.equal(
        (yield* Effect.flip(filters.list({})))._tag,
        "ServiceUnavailable",
      );
      assert.deepEqual(yield* analytics.metadata, {
        from: "2016-01-01",
        to: "2016-12-31",
        trips: 10,
      });
      assert.deepEqual(yield* filters.list({}), { rows: [], nextCursor: null });
      assert.equal(calls, 2);
    }).pipe(
      Effect.provide(services),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
      Effect.provideService(
        HttpServerRequest.HttpServerRequest,
        viewer("token-a"),
      ),
      Effect.scoped,
    ),
  );
});
