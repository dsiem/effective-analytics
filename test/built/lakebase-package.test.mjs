import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { installPacked } from "./install-packed.mjs";

test("a packed Lakebase viewer can call RPCs without collaboration, SQL, Genie, Arrow or the PostgreSQL driver", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "lakebase-consumer-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(
    join(cwd, "package.json"),
    JSON.stringify({
      private: true,
      type: "module",
      dependencies: {
        "@effective-analytics/databricks-lakebase":
          "file:./databricks-lakebase.tgz",
        effect: "4.2.1",
      },
    }),
  );
  await installPacked(cwd, [
    "workbench-core",
    "databricks-workspace",
    "databricks-lakebase",
  ]);
  const graph = execFileSync(
    "pnpm",
    ["list", "--prod", "--depth", "Infinity", "--json"],
    { cwd, encoding: "utf8" },
  );
  assert.doesNotMatch(
    graph,
    /"(@effective-analytics\/(databricks-(sql|genie)|workbench-collaboration)|apache-arrow|@effect\/sql-pg)"/,
  );
  await copyFile(
    new URL("./lakebase-viewer.mjs", import.meta.url),
    join(cwd, "viewer.mjs"),
  );
  execFileSync(process.execPath, ["viewer.mjs"], { cwd, stdio: "inherit" });
});
