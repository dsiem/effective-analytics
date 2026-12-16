import { execFileSync } from "node:child_process";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { standaloneConsumer } from "./install-packed.mjs";

// Explicit integration suite. Run as a non-root user with PostgreSQL tools on PATH.
test("packed native Lakebase isolates actors on one PostgreSQL connection", async (t) => {
  const cwd = await standaloneConsumer(
    t,
    ["databricks-lakebase", "databricks-workspace"],
    [],
    {
      "@effect/sql-pg": "4.2.1",
    },
  );
  await copyFile(
    new URL("./lakebase-native-consumer.mjs", import.meta.url),
    join(cwd, "consumer.mjs"),
  );
  await copyFile(
    new URL("./lakebase-native-fixture.mjs", import.meta.url),
    join(cwd, "fixture.mjs"),
  );
  execFileSync(process.execPath, ["fixture.mjs"], { cwd, stdio: "inherit" });
});
