import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { standaloneConsumer, productionGraph } from "./install-packed.mjs";

test("a packed Lakebase viewer can call RPCs without Workbench, SQL, Genie, Arrow or the PostgreSQL driver", async (t) => {
  const cwd = await standaloneConsumer(
    t,
    ["databricks-lakebase"],
    ["service-contracts", "databricks-workspace"],
  );
  assert.doesNotMatch(
    productionGraph(cwd),
    /"(@effective-analytics\/(databricks-(sql|genie)|workbench-[^"]+)|apache-arrow|@effect\/sql-pg)"/,
  );
  await copyFile(
    new URL("./lakebase-viewer.mjs", import.meta.url),
    join(cwd, "viewer.mjs"),
  );
  execFileSync(process.execPath, ["viewer.mjs"], { cwd, stdio: "inherit" });
});
