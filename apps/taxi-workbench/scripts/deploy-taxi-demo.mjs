import { execFileSync } from "node:child_process";
import {
  bundleResources,
  bundleTarget,
  databricksJson,
  deployedAppName,
} from "./lib/databricks.mjs";
import { initializeLakebase, lakebaseEnv } from "./lib/lakebase.mjs";

const target = bundleTarget("deploy-taxi-demo");
const bundle = (command, ...args) =>
  execFileSync("databricks", ["bundle", command, "-t", target, ...args], {
    stdio: "inherit",
  });

execFileSync(
  "pnpm",
  ["--filter", "@effective-analytics/taxi-workbench^...", "run", "build"],
  {
    stdio: "inherit",
  },
);
bundle("deploy", "--select", "jobs.seed_trip_snapshot");
bundle("run", "seed_trip_snapshot");
bundle("deploy");

const resources = bundleResources(target);
const env = lakebaseEnv(resources);
const principal = databricksJson(
  "apps",
  "get",
  deployedAppName(resources),
)?.service_principal_client_id;
if (typeof principal !== "string" || !principal.trim()) {
  throw new Error("Missing the deployed app service principal.");
}
bundle(
  "run",
  "grant_trip_access",
  "--params",
  `app_service_principal_id=${principal}`,
);
initializeLakebase(env);
bundle("run", "app");
