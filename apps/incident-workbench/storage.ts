import { Schema as S } from "effect";
import { commit, requireRevision, type Change } from "./changes";
import { Snapshot, readSnapshot } from "./snapshot";
import { exportFingerprint } from "./pipeline-export";
import { seed } from "./seed";

const key = "incident-workbench.v1";
const decodeSnapshot = S.decodeUnknownSync(Snapshot);
const isApiError = S.is(S.Struct({ error: S.NonEmptyString }));

async function request(init?: RequestInit): Promise<Snapshot> {
  const response = await fetch("/api/incidents", init);
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    throw Error(
      isApiError(body)
        ? body.error
        : "The local incident API could not process the request.",
    );
  }
  return decodeSnapshot(await response.json());
}

function readLocal(): Snapshot {
  const raw = localStorage.getItem(key);
  if (raw !== null) return readSnapshot(JSON.parse(raw));
  const initial = { revision: 0, workspace: seed(Date.now()) };
  localStorage.setItem(key, JSON.stringify(initial));
  return initial;
}

export async function read(): Promise<Snapshot> {
  if (import.meta.env.DEV) return request();
  // Static previews without Web Locks can still open the workspace.
  return navigator.locks
    ? navigator.locks.request(key, readLocal)
    : readLocal();
}

export async function write(
  revision: number,
  change: Change,
): Promise<Snapshot> {
  if (import.meta.env.DEV) {
    return request({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision, change }),
    });
  }
  return navigator.locks.request(key, async () => {
    const current = readLocal();
    requireRevision(current, revision);
    const fingerprint =
      change.kind === "pipelineCheck"
        ? await exportFingerprint(current.workspace)
        : undefined;
    const next = commit(current, change, Date.now(), fingerprint);
    if (next !== current) localStorage.setItem(key, JSON.stringify(next));
    return next;
  });
}
