import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { standaloneConsumer, productionGraph } from "./install-packed.mjs";

test("packed Workspace and Genie preserve service failures without Workbench", async (t) => {
  const cwd = await standaloneConsumer(
    t,
    ["databricks-workspace", "databricks-genie"],
    [],
  );
  assert.doesNotMatch(
    productionGraph(cwd),
    /"@effective-analytics\/(workbench-|databricks-jobs)/,
  );
  await copyFile(
    new URL("./workspace-consumer.mjs", import.meta.url),
    join(cwd, "app.mjs"),
  );
  execFileSync(process.execPath, ["app.mjs"], { cwd, stdio: "inherit" });
});

test("packed Jobs submits and reads runs with only Workspace and Effect", async (t) => {
  const cwd = await standaloneConsumer(
    t,
    ["databricks-jobs"],
    ["databricks-workspace"],
  );
  assert.doesNotMatch(
    productionGraph(cwd),
    /"@effective-analytics\/(workbench-|databricks-(genie|sql|lakebase))/,
  );
  await copyFile(
    new URL("./jobs-consumer.mjs", import.meta.url),
    join(cwd, "app.mjs"),
  );
  execFileSync(process.execPath, ["app.mjs"], { cwd, stdio: "inherit" });
});
