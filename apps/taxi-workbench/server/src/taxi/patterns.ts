import { Effect, Schema } from "effect";
import { edges, Pattern } from "@effective-analytics/taxi-contracts/patterns";
import type { Filters } from "@effective-analytics/taxi-contracts/filters";
import type { TaxiSnapshot } from "./snapshot.js";

export const makePatterns = (taxi: TaxiSnapshot) => (filters: Filters) =>
  Effect.gen(function* () {
    const { sql, source, read } = yield* taxi;
    const distance = sql`COALESCE(CAST(trip_distance AS DOUBLE), 0)`;
    const fare = sql`COALESCE(CAST(fare_amount AS DOUBLE), 0)`;
    const duration = sql`CAST(COALESCE(timestampdiff(SECOND, tpep_pickup_datetime, tpep_dropoff_datetime) / 60.0, 0) AS DOUBLE)`;
    const band = (column: typeof distance, bounds: readonly number[]) =>
      bounds.reduce(
        (index, edge) =>
          sql`${index} + CASE WHEN ${column} >= ${edge} THEN 1 ELSE 0 END`,
        sql`0`,
      );
    return yield* read(
      Schema.toCodecStringTree(Pattern),
      source.aggregate({
        filters,
        dimensions: {
          distanceBand: band(distance, edges.distance),
          fareBand: band(fare, edges.fare),
          durationBand: band(duration, edges.duration),
        },
        measures: {
          trips: sql`CAST(COUNT(*) AS DOUBLE)`,
          revenue: sql`SUM(${fare})`,
          miles: sql`SUM(${distance})`,
          minutes: sql`SUM(${duration})`,
        },
      }),
    );
  }).pipe(Effect.withSpan("analytics.patterns"));
