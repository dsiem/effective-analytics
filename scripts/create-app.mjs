import { execFileSync } from "node:child_process";
import { copyFile, mkdir, glob, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

const [destination, ...extra] = process.argv.slice(2);
if (!destination || extra.length) {
  console.error("Usage: pnpm run create-app ../my-report");
  process.exit(1);
}

const target = resolve(destination);
const starter = "apps/order-insights";
const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));
const writeJson = (file, value) =>
  writeFile(join(target, file), JSON.stringify(value, null, 2) + "\n");

try {
  await mkdir(target);
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.error(`Choose a new directory. ${target} already exists.`);
  process.exit(1);
}

const project = await readJson(join(starter, "package.json"));
const { engines, packageManager } = await readJson("package.json");
project.name = basename(target)
  .toLowerCase()
  .replace(/[^a-z0-9-]+/g, "-");
project.engines = engines;
project.packageManager = packageManager;

// Keep the demo, tests and deployment entry identical to the workspace app.
for (const file of ["README.md", "app.yaml", "stage.mjs"]) {
  await copyFile(join(starter, file), join(target, file));
}
for (const file of ["LICENSE", ".nvmrc", ".gitignore"]) {
  await copyFile(file, join(target, file));
}
for await (const file of glob(
  [
    "src/**/*.ts",
    "src/**/*.css",
    "test/**/*.ts",
    "test/**/*.mjs",
    "test/**/*.py",
  ],
  {
    cwd: starter,
  },
)) {
  await mkdir(dirname(join(target, file)), { recursive: true });
  await copyFile(join(starter, file), join(target, file));
}
const base = await readJson("tsconfig.json");
const { compilerOptions, include } = await readJson(
  join(starter, "tsconfig.json"),
);
await writeJson("tsconfig.json", {
  compilerOptions: { ...base.compilerOptions, ...compilerOptions },
  include,
});

await mkdir(join(target, "vendor"));
for (const name of ["sql-warehouse", "query"]) {
  const pkg = "@effective-analytics/" + name;
  const archive = "vendor/" + name + ".tgz";
  execFileSync(
    "pnpm",
    [
      "--filter",
      pkg,
      "pack",
      "--ignore-scripts",
      "--out",
      join(target, archive),
    ],
    { stdio: "pipe" },
  );
  project.dependencies[pkg] = "file:./" + archive;
}
await writeFile(
  join(target, "pnpm-workspace.yaml"),
  "allowBuilds:\n  esbuild: true\n",
);
await writeJson("package.json", project);
console.log(
  `Created ${target}\nRun pnpm install and pnpm dev in that directory.`,
);
