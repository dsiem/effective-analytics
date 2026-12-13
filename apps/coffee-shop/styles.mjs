import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { preprocessCSS, resolveConfig } from "vite";

const file = resolve("src/style.css");
const config = await resolveConfig({}, "build");
const { code } = await preprocessCSS(
  await readFile(file, "utf8"),
  file,
  config,
);
await writeFile("dist/src/style.css", code);
