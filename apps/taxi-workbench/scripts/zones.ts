import { Provider, Q, Scalar } from "@effective-analytics/query";
import type { Filters } from "@effective-analytics/taxi-contracts/filters";

export const Trips = Q.relation("Trips", {
  tpep_pickup_datetime: Scalar.nullable(Scalar.timestamp),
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

export const zones = Q.aggregate(
  filtered,
  (trip) => ({ zip: trip.pickup_zip }),
  ({ key, rows }) => ({
    zip: key.zip,
    trips: rows.count(),
    revenue: rows.sum((trip) => trip.fare_amount),
    avg_fare: rows.avg((trip) => trip.fare_amount),
  }),
);

export const zoneInput = (filters: Filters): Q.Input<typeof zones> => ({
  from: filters.from ?? null,
  to: filters.to ?? null,
  zip: filters.zip ?? null,
});

export function snapshotZones({
  schema,
  table,
}: {
  schema: string;
  table: string;
}) {
  const source = Q.source("taxi", [schema, table], Trips.fields);
  return Q.provide(zones, Provider.bind(Trips, Q.table(source)));
}
