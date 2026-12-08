import {
  commit,
  readSnapshot as decode,
  type Snapshot,
  type Change,
} from "./changes";
import { exportFingerprint } from "./pipeline-export";
import { seed } from "./seed";

const key = "incident-workbench.v1";

export async function read(): Promise<Snapshot> {
  if (import.meta.env.DEV) {
    const result = await fetch("/api/incidents");
    if (!result.ok) throw Error("Cannot read the local incident API.");
    return decode(await result.json());
  }
  const raw = localStorage.getItem(key);
  if (raw) return decode(JSON.parse(raw));
  const initial = { revision: 0, workspace: seed(Date.now()) };
  localStorage.setItem(key, JSON.stringify(initial));
  return initial;
}
export async function write(
  revision: number,
  change: Change,
): Promise<Snapshot> {
  if (import.meta.env.DEV) {
    const response = await fetch("/api/incidents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision, change }),
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "Could not save.");
    return decode(data);
  }
  return navigator.locks.request(key, async () => {
    const current = await read();
    if (current.revision !== revision)
      throw Error("The workspace changed. Review the latest data and retry.");
    const fingerprint =
      change.kind === "pipelineCheck"
        ? await exportFingerprint(current.workspace)
        : undefined;
    const next = commit(current, change, Date.now(), fingerprint);
    localStorage.setItem(key, JSON.stringify(next));
    return next;
  });
}
