import { bundleResources, bundleTarget } from "./lib/databricks.mjs";
import { initializeLakebase, lakebaseEnv } from "./lib/lakebase.mjs";

const resources = bundleResources(bundleTarget("setup-lakebase"));
initializeLakebase(lakebaseEnv(resources));
