import { Provider, Q, Scalar } from "@effective-analytics/query";
import type { Filters } from "@effective-analytics/taxi-contracts/filters";

export const Trips = Q.relation("Trips", {
  tpep_pickup_datetime: Scalar.nullable(Scalar.timestamp),
  tpep_dropoff_datetime: Scalar.nullable(Scalar.timestamp),
  trip_distance: Scalar.nullable(Scalar.double),
  pickup_zip: Scalar.nullable(Scalar.text),
  fare_amount: Scalar.nullable(Scalar.double),
});

const from = Q.param("from", Scalar.nullable(Scalar.date));
const to = Q.param("to", Scalar.nullable(Scalar.date));
const zip = Q.param("zip", Scalar.nullable(Scalar.text));
const filtered = Q.where(Q.from(Trips), (trip) => {
  const day = Q.dateOf(trip.tpep_pickup_datetime);
  return Q.and(
    Q.or(Q.isNull(from), Q.gte(day, from)),
    Q.or(Q.isNull(to), Q.lte(day, to)),
    Q.or(Q.isNull(zip), Q.eq(trip.pickup_zip, zip)),
  );
});

const zero = Q.literal(Scalar.double, 0);
const unknownZip = Q.literal(Scalar.text, "Unknown");
const minute = Q.literal(Scalar.double, 60);

export const zones = Q.orderBy(
  Q.aggregate(
    filtered,
    (trip) => ({ zip: Q.coalesce(trip.pickup_zip, unknownZip) }),
    ({ key, rows }) => ({
      zip: key.zip,
      trips: rows.count(),
      revenue: Q.coalesce(
        rows.sum((trip) => trip.fare_amount),
        zero,
      ),
      avg_fare: Q.coalesce(
        rows.avg((trip) => trip.fare_amount),
        zero,
      ),
    }),
  ),
  (row) => [Q.desc(row.trips), Q.asc(row.zip)],
);

const summary = Q.aggregate(
  filtered,
  () => ({}),
  ({ rows }) => ({
    trips: rows.count(),
    revenue: Q.coalesce(
      rows.sum((trip) => trip.fare_amount),
      zero,
    ),
    avg_fare: Q.coalesce(
      rows.avg((trip) => trip.fare_amount),
      zero,
    ),
    avg_distance: Q.coalesce(
      rows.avg((trip) => trip.trip_distance),
      zero,
    ),
    avg_duration: Q.coalesce(
      rows.avg((trip) =>
        Q.divide(
          Q.timestampDiffSeconds(
            trip.tpep_pickup_datetime,
            trip.tpep_dropoff_datetime,
          ),
          minute,
        ),
      ),
      zero,
    ),
  }),
);

const daily = Q.orderBy(
  Q.aggregate(
    filtered,
    (trip) => ({ day: Q.dateOf(trip.tpep_pickup_datetime) }),
    ({ key, rows }) => ({
      day: key.day,
      trips: rows.count(),
      revenue: Q.coalesce(
        rows.sum((trip) => trip.fare_amount),
        zero,
      ),
    }),
  ),
  (row) => [Q.asc(row.day)],
);

const hourly = Q.orderBy(
  Q.aggregate(
    filtered,
    (trip) => ({ hour: Q.hour(trip.tpep_pickup_datetime) }),
    ({ key, rows }) => ({
      hour: key.hour,
      trips: rows.count(),
      avg_fare: Q.coalesce(
        rows.avg((trip) => trip.fare_amount),
        zero,
      ),
    }),
  ),
  (row) => [Q.asc(row.hour)],
);

export const reportInput = (filters: Filters): Q.Input<typeof zones> => ({
  from: filters.from ?? null,
  to: filters.to ?? null,
  zip: filters.zip ?? null,
});

export function snapshotReports({
  schema,
  table,
}: {
  schema: string;
  table: string;
}) {
  const source = Q.source("taxi", [schema, table], Trips.fields);
  const provider = Provider.bind(Trips, Q.table(source));
  return {
    summary: Q.provide(summary, provider),
    daily: Q.provide(daily, provider),
    hourly: Q.provide(hourly, provider),
    zones: Q.provide(zones, provider),
  };
}
