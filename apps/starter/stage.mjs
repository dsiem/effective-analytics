import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";

const pkg = JSON.parse(await readFile("package.json", "utf8"));
const target = await mkdtemp("dist/app-");
for (const file of ["dist/src", "dist/web", "vendor", "app.yaml"]) {
  await cp(file, target + "/" + file, { recursive: true });
}
const { name, dependencies } = pkg;
await writeFile(
  target + "/package.json",
  JSON.stringify(
    { name, private: true, type: "module", dependencies },
    null,
    2,
  ) + "\n",
);
console.log("Deploy the contents of", target);
