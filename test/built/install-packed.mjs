import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function installPacked(consumer, names) {
  // Use the completed build while the server smoke test reads the same files.
  for (const name of names) {
    execFileSync("pnpm", [
      "--filter",
      "@effective-analytics/" + name,
      "pack",
      "--ignore-scripts",
      "--out",
      join(consumer, name + ".tgz"),
    ]);
  }
  await writeFile(
    join(consumer, "pnpm-workspace.yaml"),
    [
      "overrides:",
      ...names.map(
        (name) => `  "@effective-analytics/${name}": file:./${name}.tgz`,
      ),
      "",
    ].join("\n"),
  );
  execFileSync("pnpm", ["install", "--strict-peer-dependencies"], {
    cwd: consumer,
    stdio: "inherit",
  });
}
