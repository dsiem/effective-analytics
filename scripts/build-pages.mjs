import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const output = resolve("dist/pages");
mkdirSync(output, { recursive: true });
copyFileSync("docs/index.html", resolve(output, "index.html"));

function pnpm(...args) {
  execFileSync("pnpm", args, { stdio: "inherit" });
}
pnpm(
  "--filter",
  "./packages/*",
  "--filter",
  "@effective-analytics/taxi-contracts",
  "run",
  "build",
);
for (const [path, app, script] of [
  ["query", "query-playground", "build"],
  ["table", "table-playground", "build"],
  ["taxi", "taxi-workbench", "build:pages"],
]) {
  pnpm(
    "--filter",
    "@effective-analytics/" + app,
    "run",
    script,
    "--base",
    "./",
    "--outDir",
    resolve(output, path),
    "--emptyOutDir",
  );
}
