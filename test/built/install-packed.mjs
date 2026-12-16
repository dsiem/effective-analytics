import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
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

export function productionGraph(cwd) {
  return execFileSync(
    "pnpm",
    ["list", "--prod", "--depth", "Infinity", "--json"],
    { cwd, encoding: "utf8" },
  );
}

export async function standaloneConsumer(t, direct, transitive, peers = {}) {
  const cwd = await mkdtemp(join(tmpdir(), direct[0] + "-consumer-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const dependencies = { effect: "4.2.1", ...peers };
  for (const name of direct)
    dependencies["@effective-analytics/" + name] = "file:./" + name + ".tgz";
  await writeFile(
    join(cwd, "package.json"),
    JSON.stringify({ private: true, type: "module", dependencies }),
  );
  await installPacked(cwd, [...direct, ...transitive]);
  return cwd;
}
