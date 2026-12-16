import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmod, copyFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { standaloneConsumer } from "./install-packed.mjs";

// Explicit integration suite. Run as a non-root user with PostgreSQL tools on PATH.
test("packed native Lakebase isolates actors on one PostgreSQL connection", async (t) => {
  const cwd = await standaloneConsumer(
    t,
    ["databricks-lakebase", "databricks-workspace"],
    [],
    {
      "@effect/sql-pg": "4.2.1",
    },
  );
  await copyFile(
    new URL("./lakebase-native-consumer.mjs", import.meta.url),
    join(cwd, "consumer.mjs"),
  );
  const run = (command, args) =>
    execFileSync(command, args, { cwd, stdio: "inherit" });
  const password = randomBytes(24).toString("hex");
  await writeFile(join(cwd, "password"), password + "\n", { mode: 0o600 });
  run("initdb", [
    "-D",
    "data",
    "-U",
    "fixture",
    "--pwfile=password",
    "--auth=scram-sha-256",
    "--no-locale",
    "-E",
    "UTF8",
  ]);
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=IP:127.0.0.1,DNS:localhost",
      "-keyout",
      "data/server.key",
      "-out",
      "data/server.crt",
    ],
    { cwd },
  );
  await chmod(join(cwd, "data/server.key"), 0o600);
  const probe = createServer();
  await new Promise((resolve, reject) =>
    probe.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  run("pg_ctl", [
    "-D",
    "data",
    "-l",
    "server.log",
    "-o",
    `-h 127.0.0.1 -p ${port} -c unix_socket_directories='' -c ssl=on`,
    "-w",
    "start",
  ]);
  try {
    execFileSync(process.execPath, ["consumer.mjs"], {
      cwd,
      stdio: "inherit",
      timeout: 60_000,
      env: {
        ...process.env,
        NODE_EXTRA_CA_CERTS: join(cwd, "data/server.crt"),
        FIXTURE_PORT: String(port),
      },
    });
  } finally {
    run("pg_ctl", ["-D", "data", "-m", "immediate", "-w", "stop"]);
  }
});
