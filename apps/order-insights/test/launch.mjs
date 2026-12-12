import { spawn } from "node:child_process";
import { once } from "node:events";
export async function launch(t, cwd, args, env = {}) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { DATABRICKS_APP_PORT: "0", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const closed = once(child, "close");
  t.after(async () => {
    child.kill();
    await closed;
  });
  let log = "";
  child.stderr.on("data", (data) => {
    log += data;
  });
  for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
    log += chunk;
    const url = log.match(/http:\/\/127\.0\.0\.1:\d+/);
    if (url) return url[0];
  }
  throw new Error(log);
}
