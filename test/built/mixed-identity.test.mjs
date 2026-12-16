import { execFileSync } from "node:child_process";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { standaloneConsumer } from "./install-packed.mjs";

test("packed native discovery uses the app while SQL runs as each viewer", async (t) => {
  const cwd = await standaloneConsumer(
    t,
    ["databricks-workspace", "databricks-lakebase", "databricks-sql"],
    [],
    { "@effect/sql-pg": "4.2.1" },
  );
  await copyFile(
    new URL("./mixed-identity-consumer.mjs", import.meta.url),
    join(cwd, "app.mjs"),
  );
  execFileSync(process.execPath, ["app.mjs"], { cwd, stdio: "inherit" });
});
