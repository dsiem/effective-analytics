import { installTaxiPolicies } from "./collaboration-policy.js";
import type { SqlClient } from "effect/sql/SqlClient";
import { installCollaboration } from "@effective-analytics/databricks-lakebase/collaboration-setup";

// Explicit setup command only. App startup never changes database schemas.
export const initializeAppSchema = (sql: SqlClient) =>
  installCollaboration(sql, {
    application: "taxi-workbench",
    policies: installTaxiPolicies,
  });
