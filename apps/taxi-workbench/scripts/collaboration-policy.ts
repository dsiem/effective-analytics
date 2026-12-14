import { Effect } from "effect";
import type { SqlClient } from "effect/sql/SqlClient";

// A viewer can also call the RPCs directly. Keep stored JSON readable by the
// Taxi codecs even when a write did not go through the HTTP handlers.
export const installTaxiPolicies = Effect.fn(function* (sql: SqlClient) {
  yield* sql`CREATE SCHEMA IF NOT EXISTS app`;
  yield* sql`GRANT USAGE ON SCHEMA app TO ea_collaborator`;
  yield* sql`CREATE OR REPLACE FUNCTION app.valid_filters(f jsonb) RETURNS boolean
    LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
      SELECT jsonb_typeof(f)='object' AND f - ARRAY['from','to','zip']='{}'
        AND (NOT f ? 'zip' OR (jsonb_typeof(f->'zip')='string' AND f->>'zip' ~ '^[0-9]{5}$'))
        AND NOT EXISTS (
          SELECT FROM unnest(ARRAY['from','to']) k WHERE f ? k AND
          (jsonb_typeof(f->k)<>'string' OR f->>k !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            OR NOT pg_input_is_valid(f->>k,'date'))
        )
        AND (NOT f ?& ARRAY['from','to'] OR f->>'from' <= f->>'to')
    $$`;
  yield* sql`CREATE OR REPLACE FUNCTION app.valid_details(d jsonb) RETURNS boolean
    LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
      SELECT jsonb_typeof(d)='object'
        AND jsonb_typeof(d->'source_file')='string' AND ea_collaboration.units(d->>'source_file') BETWEEN 1 AND 160
        AND jsonb_typeof(d->'store_and_fwd_flag') IN ('string','null')
        AND NOT EXISTS (
          SELECT FROM unnest(ARRAY['vendor_id','passenger_count','rate_code_id','payment_type']) k
          WHERE (jsonb_typeof(d->k)='null' OR (jsonb_typeof(d->k)='number'
            AND (d->>k)::numeric=trunc((d->>k)::numeric)
            AND abs((d->>k)::numeric)<=9007199254740991)) IS NOT TRUE
        )
        AND NOT EXISTS (
          SELECT FROM unnest(ARRAY['tip_amount','tolls_amount','extra','mta_tax','improvement_surcharge','total_amount']) k
          WHERE (jsonb_typeof(d->k)='null' OR (jsonb_typeof(d->k)='number'
            AND pg_input_is_valid(d->>k,'double precision'))) IS NOT TRUE
        )
        AND NOT EXISTS (
          SELECT FROM unnest(ARRAY['pickup_location','dropoff_location']) k
          WHERE (jsonb_typeof(d->k)='null' OR (
            jsonb_typeof(d->k->'longitude')='number' AND (d->k->>'longitude')::numeric BETWEEN -180 AND 180
            AND jsonb_typeof(d->k->'latitude')='number' AND (d->k->>'latitude')::numeric BETWEEN -90 AND 90
          )) IS NOT TRUE
        )
    $$`;
  yield* sql`CREATE OR REPLACE FUNCTION app.valid_snapshot(key text,t jsonb) RETURNS boolean
    LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
      SELECT jsonb_typeof(t)='object' AND t->>'trip_id'=key
        AND NOT EXISTS (
          SELECT FROM (VALUES ('trip_id',256),('pickup_at',80),('dropoff_at',80),('pickup_zip',32),('dropoff_zip',32)) fields(k,n)
          WHERE (jsonb_typeof(t->k)='string' AND ea_collaboration.units(t->>k) BETWEEN 1 AND n) IS NOT TRUE
        )
        AND NOT EXISTS (
          SELECT FROM unnest(ARRAY['distance','fare','duration']) k
          WHERE (jsonb_typeof(t->k)='number' AND pg_input_is_valid(t->>k,'double precision')) IS NOT TRUE
        )
        AND (NOT t ? 'details' OR app.valid_details(t->'details'))
    $$`;
  yield* sql`GRANT EXECUTE ON FUNCTION app.valid_filters(jsonb), app.valid_snapshot(text,jsonb), app.valid_details(jsonb)
    TO ea_collaborator`;
  yield* sql`DROP POLICY IF EXISTS taxi_snapshot ON ea_collaboration.record_comments`;
  yield* sql`CREATE POLICY taxi_snapshot ON ea_collaboration.record_comments AS RESTRICTIVE FOR INSERT TO ea_collaborator
    WITH CHECK (app.valid_snapshot(record_id,snapshot) IS TRUE)`;
  yield* sql`DROP POLICY IF EXISTS taxi_filters ON ea_collaboration.saved_filters`;
  yield* sql`CREATE POLICY taxi_filters ON ea_collaboration.saved_filters AS RESTRICTIVE TO ea_collaborator
    USING (true) WITH CHECK (app.valid_filters(filters) IS TRUE)`;
});
