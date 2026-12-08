import { Schema as S } from "effect";
import { restoreDemoSamples } from "./seed.ts";
import {
  Workspace,
  ViewSpec,
  Finding,
  Rule,
  Observation,
  Status,
  Resolution,
  type Incident,
  Severity,
  ingest,
  report,
  triage,
} from "./domain.ts";

export const Snapshot = S.Struct({ revision: S.Int, workspace: Workspace });
export type Snapshot = typeof Snapshot.Type;

export const Report = S.Struct({
  title: S.String,
  description: S.String,
  device: S.String,
  version: S.String,
  severity: Severity,
  owner: S.String,
});
export const Patch = S.Struct({
  status: S.optionalKey(Status),
  resolution: S.optionalKey(Resolution),
  severity: S.optionalKey(Severity),
  owner: S.optionalKey(S.String),
});
export const Change = S.Union([
  S.Struct({ kind: S.Literal("saveView"), view: ViewSpec }),
  S.Struct({ kind: S.Literal("removeView"), id: S.Int }),
  S.Struct({ kind: S.Literal("pin"), finding: Finding }),
  S.Struct({ kind: S.Literal("annotate"), id: S.Int, note: S.String }),
  S.Struct({ kind: S.Literal("unpin"), id: S.Int }),
  S.Struct({ kind: S.Literal("report"), fields: Report }),
  S.Struct({ kind: S.Literal("observe"), observation: Observation }),
  S.Struct({ kind: S.Literal("rule"), rule: Rule }),
  S.Struct({
    kind: S.Literal("triage"),
    ids: S.Array(S.String),
    patch: Patch,
    note: S.String,
  }),
]);
export type Change = typeof Change.Type;
export const RequestBody = S.Struct({ revision: S.Int, change: Change });

function apply(
  w: Workspace,
  c: Change,
  now: number,
  revision: number,
): Workspace {
  switch (c.kind) {
    case "saveView": {
      const views = w.views ?? [],
        name = c.view.name.trim();
      if (!name || name.length > 64)
        throw Error("Use a view name between 1 and 64 characters.");
      if (
        views.some(
          (v) =>
            v.page === c.view.page &&
            v.name.toLowerCase() === name.toLowerCase(),
        )
      )
        throw Error("A view with this name already exists.");
      return { ...w, views: [{ ...c.view, name, id: revision + 1 }, ...views] };
    }
    case "removeView":
      return { ...w, views: (w.views ?? []).filter((v) => v.id !== c.id) };
    case "pin": {
      const { finding } = c;
      if (
        finding.incident &&
        !w.incidents.some((i) => i.id === finding.incident)
      )
        throw Error("Unknown incident.");
      return {
        ...w,
        pins: [
          { ...finding, id: revision + 1, at: now, note: "" },
          ...(w.pins ?? []),
        ],
      };
    }
    case "annotate":
    case "unpin": {
      const pins = w.pins ?? [];
      if (!pins.some((p) => p.id === c.id))
        throw Error("This finding has already been removed.");
      return {
        ...w,
        pins:
          c.kind === "unpin"
            ? pins.filter((p) => p.id !== c.id)
            : pins.map((p) =>
                p.id === c.id ? { ...p, note: c.note.trim() } : p,
              ),
      };
    }
    case "report": {
      const f = c.fields;
      const description = f.description.trim();
      const title =
        f.title.trim() || description.split("\n")[0]?.slice(0, 100) || "";
      if (!title) throw Error("Enter a title or a description.");
      return report(
        w,
        {
          ...f,
          title,
          description,
          device: f.device.trim(),
          version: f.version.trim(),
        },
        now,
      );
    }
    case "observe":
      return ingest(w, c.observation, now);
    case "triage":
      if (
        !c.ids.length ||
        c.ids.some((id) => !w.incidents.some((i) => i.id === id))
      )
        throw Error("Select existing incidents.");
      if (c.patch.resolution && c.patch.status && c.patch.status !== "Resolved")
        throw Error("Only resolved incidents can have a resolution.");
      return triage(w, c.ids, c.patch, c.note.trim(), now);
    case "rule": {
      const r = { ...c.rule, name: c.rule.name.trim() };
      const existing = w.rules.find((rule) => rule.id === r.id);
      if (existing && existing.parentId !== r.parentId)
        throw Error("An existing rule cannot change parents.");
      if (
        r.parentId !== null &&
        !w.rules.some((rule) => rule.id === r.parentId)
      )
        throw Error("Choose an existing parent rule.");
      if (!/^[a-zA-Z0-9_-]+$/.test(r.id) || r.id === "manual" || !r.name.trim())
        throw Error("Invalid rule ID or name.");
      if (
        w.rules.some(
          (other) =>
            other.id !== r.id &&
            other.name.toLowerCase() === r.name.trim().toLowerCase(),
        )
      )
        throw Error("Choose a unique rule name.");
      return {
        ...w,
        rules: w.rules.some((x) => x.id === r.id)
          ? w.rules.map((x) => (x.id === r.id ? r : x))
          : [r, ...w.rules],
      };
    }
  }
}
export function commit(
  snapshot: Snapshot,
  change: Change,
  now: number,
): Snapshot {
  return {
    revision: snapshot.revision + 1,
    workspace: apply(snapshot.workspace, change, now, snapshot.revision),
  };
}

export function affected(
  before: Workspace,
  after: Workspace,
): readonly Incident[] {
  const previous = new Map(before.incidents.map((i) => [i.id, i.ruleId]));
  return after.incidents.filter((i) => previous.get(i.id) !== i.ruleId);
}

const decode = S.decodeUnknownSync(Snapshot);
const legacyRows = S.Array(S.Record(S.String, S.Unknown));
const legacy = S.Struct({
  revision: S.Int,
  workspace: S.Struct({ rules: legacyRows, incidents: legacyRows }),
});
export function readSnapshot(input: unknown): Snapshot {
  if (
    typeof input === "object" &&
    input &&
    "workspace" in input &&
    typeof input.workspace === "object" &&
    input.workspace &&
    !("recent" in input.workspace)
  ) {
    const { revision, workspace } = S.decodeUnknownSync(legacy)(input);
    input = {
      revision,
      workspace: {
        recent: [],
        rules: workspace.rules.map((r) => ({
          ...r,
          parentId: null,
          autoResolve: null,
        })),
        incidents: workspace.incidents.map((i) => ({
          ...i,
          resolution: i.status === "Resolved" ? "Unspecified" : null,
        })),
      },
    };
  }
  const snapshot = decode(input);
  return { ...snapshot, workspace: restoreDemoSamples(snapshot.workspace) };
}
