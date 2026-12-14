import { execFileSync } from "node:child_process";
import { databricksJson, deployedResourceId } from "./databricks.mjs";

export function lakebaseEnv(resources) {
  const endpoint = deployedResourceId(
    resources,
    "postgres_endpoints",
    "notebook_endpoint",
  );
  const user = databricksJson("current-user", "me")?.userName;
  if (typeof user !== "string" || !user.trim()) {
    throw new Error("Missing the workspace identity.");
  }
  return {
    LAKEBASE_ENDPOINT: endpoint,
    PGHOST: "",
    PGPORT: "5432",
    PGDATABASE: "databricks_postgres",
    PGUSER: user,
    PGPASSWORD: "",
  };
}

export function initializeLakebase(env) {
  execFileSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--conditions=analytics-source",
      "scripts/setup-lakebase.ts",
    ],
    {
      stdio: "inherit",
      env: { ...process.env, ...env },
    },
  );
}
