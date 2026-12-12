import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import {
  Compute,
  duckdbCapabilities,
  Provider,
  Q,
} from "@effective-analytics/query";
import { makeClient } from "@effective-analytics/query/duckdb";
import type { Filters } from "@effective-analytics/taxi-contracts/filters";
import {
  Trips,
  snapshotReports,
  zones,
  reportInput,
} from "../src/taxi/reports.js";

test("the ZIP report agrees on inline fixtures and a physical DuckDB snapshot", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const sql = yield* makeClient();
        const compute = Compute.make(sql, {
          database: "memory",
          target: {
            dialect: "duckdb",
            id: "local",
            access: "read-only",
            capabilities: duckdbCapabilities,
            domains: [{ domain: "taxi", database: "memory" }],
          },
        });
        const data = [
          {
            tpep_pickup_datetime: "2016-01-01 23:59:59",
            pickup_zip: "01234",
            fare_amount: 30,
          },
          {
            tpep_pickup_datetime: "2016-01-02 00:00:00",
            pickup_zip: "01234",
            fare_amount: 10,
          },
          {
            tpep_pickup_datetime: "2016-01-02 23:59:59.999999",
            pickup_zip: "01234",
            fare_amount: 15.5,
          },
          {
            tpep_pickup_datetime: "2016-01-02 12:00:00",
            pickup_zip: null,
            fare_amount: 5,
          },
          {
            tpep_pickup_datetime: "2016-01-03 00:00:00",
            pickup_zip: "01234",
            fare_amount: 40,
          },
        ].map((row) => ({
          ...row,
          tpep_dropoff_datetime: null,
          trip_distance: null,
        }));
        yield* sql`CREATE TABLE trips(tpep_pickup_datetime TIMESTAMP, pickup_zip VARCHAR, fare_amount DOUBLE, tpep_dropoff_datetime TIMESTAMP,trip_distance DOUBLE)`;
        for (const row of data) {
          yield* sql`INSERT INTO trips VALUES (${row.tpep_pickup_datetime}, ${row.pickup_zip}, ${row.fare_amount},NULL,NULL)`;
        }
        const fixtures = Provider.bind(Trips, Q.values(Trips.fields, data));
        const fixturePlan = yield* compute.plan(Q.provide(zones, fixtures));
        const tablePlan = yield* compute.plan(
          snapshotReports({ schema: "main", table: "trips" }).zones,
        );
        const read = (filters: Filters) =>
          Effect.gen(function* () {
            const expected = yield* compute.execute(
              fixturePlan,
              reportInput(filters),
            );
            const actual = yield* compute.execute(
              tablePlan,
              reportInput(filters),
            );
            assert.deepEqual(new Set(actual), new Set(expected));
            return actual;
          });
        const day = { from: "2016-01-02", to: "2016-01-02" };
        const zone = {
          zip: "01234",
          trips: 2n,
          revenue: 25.5,
          avg_fare: 12.75,
        };
        assert.deepEqual(
          new Set(yield* read(day)),
          new Set([
            zone,
            { zip: "Unknown", trips: 1n, revenue: 5, avg_fare: 5 },
          ]),
        );
        assert.deepEqual(yield* read({ ...day, zip: "01234" }), [zone]);
        assert.deepEqual(yield* read({ zip: "99999" }), []);
        assert.equal((yield* read({})).length, 2);
      }),
    ),
  );
});
