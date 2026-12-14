import { Effect } from "effect";
import type * as SqlClient from "effect/sql/SqlClient";
import * as SavedFilters from "@effective-analytics/workbench-core/saved-filters";
import * as RecordComments from "@effective-analytics/workbench-core/record-comments";

export const taxiSavedFilterTable = {
  schema: "app",
  name: "user_saved_filters",
};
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
) =>
  sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`SELECT pg_advisory_xact_lock(58302611)`;
      yield* SavedFilters.initializeTable(sql, taxiSavedFilterTable);
      yield* RecordComments.initializeTable(sql, taxiCommentTable);
      if (appPrincipal) {
        yield* sql`GRANT USAGE ON SCHEMA app TO ${sql(appPrincipal)}`;
        yield* sql`GRANT SELECT, INSERT, UPDATE, DELETE ON ${sql(taxiSavedFilterTable.schema)}.${sql(taxiSavedFilterTable.name)} TO ${sql(appPrincipal)}`;
        yield* sql`GRANT SELECT, INSERT, UPDATE ON app.trip_comments TO ${sql(appPrincipal)}`;
      }
    }),
  );
