import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { standaloneConsumer, productionGraph } from "./install-packed.mjs";

test("packed Workspace Jobs and Genie preserve service failures without Workbench", async (t) => {
  const cwd = await standaloneConsumer(
    t,
    ["databricks-workspace", "databricks-genie"],
    ["service-contracts"],
  );
  assert.doesNotMatch(
    productionGraph(cwd),
    /"@effective-analytics\/workbench-/,
  );
  await copyFile(
    new URL("./workspace-consumer.mjs", import.meta.url),
    join(cwd, "app.mjs"),
  );
  execFileSync(process.execPath, ["app.mjs"], { cwd, stdio: "inherit" });
});
