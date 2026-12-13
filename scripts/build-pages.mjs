import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const output = resolve("dist/pages");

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
pnpm("exec", "vite", "build", "docs", "--base", "./", "--outDir", output);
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
    ...(path === "taxi" ? [] : ["--mode", "pages"]),
    "--base",
    "./",
    "--outDir",
    resolve(output, path),
    "--emptyOutDir",
  );
}

pnpm("--filter", "@effective-analytics/coffee-shop", "run", "build");
execFileSync(
  process.execPath,
  ["apps/coffee-shop/pages.mjs", resolve(output, "coffee")],
  {
    stdio: "inherit",
  },
);
