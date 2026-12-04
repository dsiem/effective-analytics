import { Effect } from "effect";
import type * as SqlClient from "effect/sql/SqlClient";
import * as SavedViews from "@dsiem/workbench-core/saved-views";
import * as RecordComments from "@dsiem/workbench-core/record-comments";

export const taxiSavedViewTable = { schema: "app", name: "saved_views" };
export const taxiCommentTable = {
  schema: "app",
  name: "trip_comments",
  keyColumn: "trip_key",
  snapshotColumn: "trip",
};

// Explicit setup command only. App startup never changes database schemas.
export const initializeAppSchema = (
  sql: SqlClient.SqlClient,
  appPrincipal?: string,
  ticketsOnly = false,
) =>
  sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`SELECT pg_advisory_xact_lock(58302611)`;
      yield* sql`CREATE SCHEMA IF NOT EXISTS app`;
      yield* sql`CREATE TABLE IF NOT EXISTS app.tickets (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        version integer NOT NULL DEFAULT 1,
        title varchar(160) NOT NULL,
        description text NOT NULL,
        category varchar(48) NOT NULL,
        priority text NOT NULL,
        status text NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      )`;
      if (appPrincipal) {
        yield* sql`GRANT USAGE ON SCHEMA app TO ${sql(appPrincipal)}`;
        yield* sql`GRANT SELECT, INSERT, UPDATE ON app.tickets TO ${sql(appPrincipal)}`;
      }
      if (ticketsOnly) return;
      yield* SavedViews.initializeTable(sql, taxiSavedViewTable);
      yield* RecordComments.initializeTable(sql, taxiCommentTable);
      if (appPrincipal) {
        yield* sql`GRANT SELECT, INSERT, UPDATE, DELETE ON app.saved_views TO ${sql(appPrincipal)}`;
        yield* sql`GRANT SELECT, INSERT, UPDATE ON app.trip_comments TO ${sql(appPrincipal)}`;
      }
    }),
  );
