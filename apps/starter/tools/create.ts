import { execFile } from "node:child_process";
import { copyFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";
import { problem, type render } from "./catalog.js";

const run = promisify(execFile);
const starter = resolve(import.meta.dirname, "..");
const root = resolve(starter, "../..");

export async function create(
  destination: string,
  model?: ReturnType<typeof render>,
  workflow = false,
) {
  const name = basename(destination);
  if (!/^[a-z][a-z0-9-]{0,62}$/.test(name))
    throw problem("Choose a lowercase folder name like monthly-sales.");
  const output = resolve(destination);
  if (existsSync(output))
    throw problem("Choose a new folder. Existing files are never replaced.");
  try {
    await run(
      "pnpm",
      ["--filter", "@effective-analytics/starter^...", "run", "build"],
      { cwd: root },
    );
  } catch {
    throw problem(
      "Library build failed. Run pnpm --filter @effective-analytics/starter^... run build to see the diagnostics.",
    );
  }
  try {
    await mkdir(output);
  } catch {
    throw problem(
      "Choose a new folder inside an existing writable directory. Existing files are never replaced.",
    );
  }
  const vendor = join(output, "vendor");
  await mkdir(vendor);
  const pkg = JSON.parse(await readFile(join(starter, "package.json"), "utf8"));
  pkg.name = name;
  pkg.packageManager = JSON.parse(
    await readFile(join(root, "package.json"), "utf8"),
  ).packageManager;
  if (!workflow)
    delete pkg.dependencies["@effective-analytics/databricks-lakebase"];
  if (!model) {
    pkg.dependencies["@duckdb/node-api"] =
      pkg.devDependencies["@duckdb/node-api"];
    delete pkg.devDependencies["@duckdb/node-api"];
  }
  pkg.scripts.test = "node --import tsx --test test/*.test.ts";
  pkg.scripts.stage = "pnpm run build && node stage.mjs";
  if (model) pkg.scripts.benchmark = "node --import tsx benchmark.ts";
  pkg.scripts.check = "pnpm run typecheck && pnpm test && pnpm run build";
  const overrides: Record<string, string> = {};
  for (const id of [
    "query",
    "databricks-sql",
    "databricks-workspace",
    ...(workflow ? ["databricks-lakebase"] : []),
    "service-contracts",
    "workbench-core",
    "workbench-ui",
    "table",
    "ui-controls",
  ]) {
    const cwd = join(root, "packages", id);
    const { stdout } = await run(
      "pnpm",
      [
        "pack",
        "--json",
        "--ignore-scripts",
        "--out",
        join(vendor, id + ".tgz"),
      ],
      { cwd },
    );
    const { files }: { files: { path: string }[] } = JSON.parse(stdout);
    const packed = new Set(files.map((file) => file.path));
    const { exports }: { exports: Record<string, Record<string, string>> } =
      JSON.parse(await readFile(join(cwd, "package.json"), "utf8"));
    for (const entry of Object.values(exports)) {
      for (const file of Object.values(entry)) {
        if (file.startsWith("./dist/") && !packed.has(file.slice(2)))
          throw problem(
            `Incomplete package ${id}: missing ${file}. Rebuild and retry in a fresh directory.`,
          );
      }
    }
    const key = "@effective-analytics/" + id;
    overrides[key] = pkg.dependencies[key] = "file:./vendor/" + id + ".tgz";
  }
  await cp(join(starter, "src"), join(output, "src"), {
    recursive: true,
    filter: (path) => workflow || path !== join(starter, "src/workflow"),
  });
  await mkdir(join(output, "test"));
  for (const file of [
    "test/report.test.ts",
    "test/progress.test.ts",
    ...(workflow ? ["test/workflow.test.ts"] : []),
    "test/drilldown.test.ts",
    ...(model ? ["benchmark.ts"] : []),
    "tsconfig.json",
    "index.html",
    "dev.ts",
    "README.md",
    "stage.mjs",
  ]) {
    await copyFile(join(starter, file), join(output, file));
  }
  const skill = ".agents/skills/effective-analytics";
  await mkdir(join(output, skill), { recursive: true });
  await copyFile(
    join(root, skill, "SKILL.md"),
    join(output, skill, "SKILL.md"),
  );
  const write = (file: string, value: string) =>
    writeFile(join(output, file), value);
  const report = await readFile(join(starter, "src/report.ts"), "utf8");
  const title = name
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  await write("src/report.ts", report.replace("Studio dispatches", title));
  if (model) {
    const chart = await readFile(join(starter, "src/chart.ts"), "utf8");
    await write(
      "src/chart.ts",
      chart.replace('"Collection"', () => JSON.stringify(model.dimension)),
    );
    await write("src/fields.ts", model.fields);
    await write("src/data.ts", model.data);
  }
  // Compile the complete template in this workspace and ship plain source in either variant.
  for (const file of [
    "dev.ts",
    "src/report.ts",
    "src/routes.ts",
    "src/navigation.ts",
    "src/client.ts",
    "src/page.ts",
  ]) {
    const source = await readFile(join(output, file), "utf8");
    await write(
      file,
      source.replace(
        /^[ \t]*\/\/ @workflow\n([\s\S]*?)^[ \t]*\/\/ @end\n/gm,
        workflow ? "$1" : "",
      ),
    );
  }
  await write(
    "app.yaml",
    `command: ["node", "dist/src/server.js"]
env:
  - name: APP_BIND_HOST
    value: "0.0.0.0"
  - name: REPORT_SOURCE
    value: "${model ? "viewer" : "demo"}"
${model ? '  - name: DATABRICKS_WAREHOUSE_ID\n    valueFrom: "warehouse"\n' : ""}`,
  );
  await write("package.json", JSON.stringify(pkg, null, 2) + "\n");
  await write(
    "pnpm-workspace.yaml",
    "packages: []\nallowBuilds:\n  esbuild: true\noverrides:\n" +
      Object.entries(overrides)
        .map(([key, path]) => `  "${key}": ${path}\n`)
        .join(""),
  );
  await write(
    ".gitignore",
    "node_modules/\ndist/\n.env*\n.databricks/\n.local/\n",
  );
}
