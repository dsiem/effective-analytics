import { installTaxiPolicies } from "./collaboration-policy.js";
import { Effect } from "effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { installCollaboration } from "@effective-analytics/lakehouse/lakebase/collaboration-setup";

// Explicit setup command only. App startup never changes database schemas.
export const initializeAppSchema = (
  sql: SqlClient.SqlClient,
  appPrincipal?: string,
) =>
  sql.withTransaction(
    Effect.gen(function* () {
      yield* installCollaboration(sql, {
        comments: {
          schema: "app",
          name: "trip_comments",
          keyColumn: "trip_key",
          snapshotColumn: "trip",
        },
        savedFilters: { schema: "app", name: "user_saved_filters" },
      });
      yield* installTaxiPolicies(sql);
      if (appPrincipal) {
        const [role] =
          yield* sql`SELECT 1 FROM pg_roles WHERE rolname=${appPrincipal}`;
        if (role)
          yield* sql`REVOKE ALL ON app.user_saved_filters, app.trip_comments FROM ${sql(appPrincipal)}`;
      }
    }),
  );
