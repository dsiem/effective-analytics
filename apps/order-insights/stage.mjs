import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const target = "dist/app";
const bundle = await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  banner: {
    js: 'const require = process.getBuiltinModule("node:module").createRequire(import.meta.url);',
  },
  legalComments: "eof",
  write: false,
});

await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
await writeFile(target + "/main.js", bundle.outputFiles[0].contents);
await writeFile(
  target + "/package.json",
  JSON.stringify({ private: true, type: "module" }) + "\n",
);
await copyFile("app.yaml", target + "/app.yaml");
await copyFile("src/style.css", target + "/style.css");
console.log(
  "Databricks App ready in",
  new URL("./dist/app", import.meta.url).pathname,
);
