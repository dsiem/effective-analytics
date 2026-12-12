import { Effect, Schema, SchemaTransformation } from "effect";
import {
  type DatabricksClient,
  ResultPage,
} from "@effective-analytics/databricks-sql";
import { Day } from "@effective-analytics/taxi-contracts/schema";
import {
  decodeRefinement,
  type TripRefinement,
  type Trip,
  TripDetails,
  type TripSort,
  TripSummary,
} from "@effective-analytics/taxi-contracts/trips";
import { TripNotFound } from "../errors.js";
import type { TaxiSnapshot } from "./snapshot.js";
import { makeTripPages } from "./trip-pages.js";

type Sql = DatabricksClient.DatabricksClient;

const tripZip = (sql: Sql, key: "pickup_zip" | "dropoff_zip") =>
  sql`COALESCE(CAST(${sql(key)} AS STRING), 'Unknown')`;

const tripSummaryFields = (sql: Sql) => ({
  trip_id: sql`CAST(trip_id AS STRING)`,
  pickup_at: sql`CAST(tpep_pickup_datetime AS STRING)`,
  dropoff_at: sql`CAST(tpep_dropoff_datetime AS STRING)`,
  pickup_zip: tripZip(sql, "pickup_zip"),
  dropoff_zip: tripZip(sql, "dropoff_zip"),
  distance: sql`CAST(trip_distance AS DOUBLE)`,
  fare: sql`CAST(fare_amount AS DOUBLE)`,
  duration: sql`CAST(COALESCE(timestampdiff(SECOND,tpep_pickup_datetime,tpep_dropoff_datetime)/60.0,0) AS DOUBLE)`,
});

function refinedQuery(
  sql: Sql,
  query: TripRefinement,
  fields: ReturnType<typeof tripSummaryFields>,
) {
  // Match the displayed null defaults, but retain timestamp precision for sorting.
  const columns = {
    ...fields,
    pickup_at: sql`tpep_pickup_datetime`,
    dropoff_at: sql`tpep_dropoff_datetime`,
    fare: sql`COALESCE(${fields.fare}, 0)`,
    distance: sql`COALESCE(${fields.distance}, 0)`,
  };
  const active = query.filters.filter((rule) => !rule.disabled);
  const conditions = active.map(({ field, op, values }) => {
    const column = columns[field];
    switch (op) {
      case "in":
      case "notIn": {
        const list = sql.in(values.map((v) => v.toLowerCase()));
        return op === "in"
          ? sql`LOWER(${column}) IN ${list}`
          : sql`LOWER(${column}) NOT IN ${list}`;
      }
      case "contains":
        return sql`instr(LOWER(${column}), ${values[0].toLowerCase()}) > 0`;
      case "startsWith":
        return sql`instr(LOWER(${column}), ${values[0].toLowerCase()}) = 1`;
    }
    const day = field === "pickup_at" || field === "dropoff_at";
    const left = day ? sql`CAST(${column} AS DATE)` : column;
    const bind = (value: string) => sql.param(day ? "DATE" : "DOUBLE", value);
    const right = bind(values[0]);
    switch (op) {
      case "eq":
        return sql`${left} = ${right}`;
      case "neq":
        return sql`${left} <> ${right}`;
      case "gt":
        return sql`${left} > ${right}`;
      case "gte":
        return sql`${left} >= ${right}`;
      case "lt":
        return sql`${left} < ${right}`;
      case "lte":
        return sql`${left} <= ${right}`;
      case "between":
        return sql`${left} BETWEEN ${right} AND ${bind(values[1])}`;
    }
  });
  return {
    ...(conditions.length
      ? {
          where:
            query.match === "all" ? sql.and(conditions) : sql.or(conditions),
        }
      : {}),
    order: query.sorts.map(({ field, direction }) =>
      direction === "asc"
        ? sql`${columns[field]} ASC NULLS LAST`
        : sql`${columns[field]} DESC NULLS LAST`,
    ),
  };
}

function tripOrder(sql: Sql, sort: typeof TripSort.Type) {
  const metrics = { fare: sql`fare_amount`, distance: sql`trip_distance` };
  return [
    ...(sort === "newest" ? [] : [sql`${metrics[sort]} DESC NULLS LAST`]),
    sql`tpep_pickup_datetime DESC NULLS LAST`,
    sql`tpep_dropoff_datetime DESC NULLS LAST`,
    sql`${tripZip(sql, "pickup_zip")} ASC NULLS FIRST`,
    sql`${tripZip(sql, "dropoff_zip")} ASC NULLS FIRST`,
    ...(sort === "fare" ? [] : [sql`${metrics.fare} ASC NULLS FIRST`]),
    ...(sort === "distance" ? [] : [sql`${metrics.distance} ASC NULLS FIRST`]),
    sql`trip_id ASC`,
  ];
}

const isDay = Schema.is(Day);
const TripTimestamp = TripSummary.fields.pickup_at.check(
  Schema.isPattern(
    /^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?$/,
  ),
  Schema.makeFilter((value) => isDay(value.slice(0, 10))),
);
const NullableMeasure = Schema.NullOr(Schema.FiniteFromString).pipe(
  Schema.decodeTo(
    Schema.Finite,
    SchemaTransformation.transform({
      decode: (value) => value ?? 0,
      encode: (value) => value,
    }),
  ),
);
const WarehouseTripSummary = Schema.Struct({
  ...TripSummary.fields,
  pickup_at: TripTimestamp,
  dropoff_at: TripTimestamp,
  distance: NullableMeasure,
  fare: NullableMeasure,
  duration: Schema.FiniteFromString,
});

const WarehouseTrip = Schema.Struct({
  ...WarehouseTripSummary.fields,
  details: Schema.fromJsonString(TripDetails),
});

const tripDetailsField = (sql: Sql) =>
  sql`to_json(named_struct(
            'source_file', source_file, 'vendor_id', vendor_id,
            'passenger_count', passenger_count, 'rate_code_id', rate_code_id,
            'store_and_fwd_flag', store_and_fwd_flag, 'payment_type', payment_type,
            'pickup_location', CASE WHEN pickup_coordinates_valid THEN named_struct('longitude', pickup_longitude, 'latitude', pickup_latitude) END,
            'dropoff_location', CASE WHEN dropoff_coordinates_valid THEN named_struct('longitude', dropoff_longitude, 'latitude', dropoff_latitude) END,
            'tip_amount', CASE WHEN abs(tip_amount) < double('Infinity') THEN tip_amount END,
            'tolls_amount', CASE WHEN abs(tolls_amount) < double('Infinity') THEN tolls_amount END,
            'extra', CASE WHEN abs(extra) < double('Infinity') THEN extra END,
            'mta_tax', CASE WHEN abs(mta_tax) < double('Infinity') THEN mta_tax END,
            'improvement_surcharge', CASE WHEN abs(improvement_surcharge) < double('Infinity') THEN improvement_surcharge END,
            'total_amount', CASE WHEN abs(total_amount) < double('Infinity') THEN total_amount END
          ), map('ignoreNullFields', 'false'))`;

const decodeTripRow = Schema.decodeUnknownEffect(WarehouseTripSummary);

export const makeTrips = (taxi: TaxiSnapshot) =>
  Effect.gen(function* () {
    const { trips, tripPage } = yield* makeTripPages(
      ({ limit, sort, refine, ...filters }) =>
        Effect.gen(function* () {
          const { sql, source, run } = yield* taxi;
          const fields = tripSummaryFields(sql);
          const { order, ...restriction } = refine
            ? refinedQuery(sql, decodeRefinement(refine), fields)
            : { order: [] };
          const first = sql.jsonPage(
            source.records({
              filters,
              fields,
              ...restriction,
              orderBy: [...order, ...tripOrder(sql, sort)],
              limit: sql.param("INT", String(limit + 1)),
            }),
            { rowLimit: limit },
          );
          return yield* ResultPage.withRead(
            ResultPage.mapRowsEffect(first, decodeTripRow),
            run,
          );
        }),
    );
    const tripDetails = (tripId: Trip["trip_id"]) =>
      Effect.gen(function* () {
        const { sql, source, read } = yield* taxi;
        const [row] = yield* read(
          WarehouseTrip,
          source.records({
            filters: {},
            fields: {
              ...tripSummaryFields(sql),
              details: tripDetailsField(sql),
            },
            where: sql`trip_id = ${tripId}`,
            limit: sql.param("INT", "1"),
          }),
        );
        return (
          row ??
          (yield* new TripNotFound({
            message: "This trip is no longer in the current snapshot.",
          }))
        );
      }).pipe(Effect.withSpan("analytics.tripDetails"));
    return { trips, tripPage, tripDetails };
  });
