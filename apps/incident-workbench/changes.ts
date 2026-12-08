import { Schema as S } from "effect";
import {
  Detection,
  DetectionEvidence,
  appendDetectionEvidence,
  receiveDetection,
} from "./intake.ts";
import { importCheck } from "./pipeline-evidence.ts";
import { pipelineSnapshot } from "./pipeline-export.ts";
import { RuleChange, applyRuleChange } from "./rule-changes.ts";
import { checkRevision, type Snapshot } from "./snapshot.ts";
import { ConclusionEdit, conclusionText } from "./conclusion.ts";
import { DiscussionChange, updateThreads } from "./discussion.ts";
import {
  Workspace,
  ViewSpec,
  Finding,
  Observation,
  Status,
  Resolution,
  type Incident,
  Severity,
  ingest,
  versions,
  report,
  triage,
} from "./domain.ts";

export { Snapshot, checkRevision, readSnapshot } from "./snapshot.ts";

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
  DiscussionChange,
  S.Struct({
    kind: S.Literal("conclusion"),
    id: S.String,
    actor: S.optionalKey(S.String),
    ...ConclusionEdit.fields,
  }),
  S.Struct({ kind: S.Literal("saveView"), view: ViewSpec }),
  S.Struct({ kind: S.Literal("removeView"), id: S.Int }),
  S.Struct({ kind: S.Literal("pin"), finding: Finding }),
  S.Struct({ kind: S.Literal("annotate"), id: S.Int, note: S.String }),
  S.Struct({ kind: S.Literal("unpin"), id: S.Int }),
  S.Struct({
    kind: S.Literal("report"),
    fields: Report,
    actor: S.optionalKey(S.String),
  }),
  S.Struct({ kind: S.Literal("observe"), observation: Observation }),
  S.Struct({ kind: S.Literal("detection"), detection: Detection }),
  DetectionEvidence,
  RuleChange,
  S.Struct({ kind: S.Literal("pipelineCheck"), id: S.String, json: S.String }),
  S.Struct({
    kind: S.Literal("triage"),
    actor: S.optionalKey(S.String),
    ids: S.Array(S.String),
    patch: Patch,
    note: S.String,
  }),
]);
export type Change = typeof Change.Type;
const discussionKinds = new Set<string>(
  DiscussionChange.members.map((change) => change.fields.kind.literal),
);
export function isDiscussionChange(change: Change): change is DiscussionChange {
  return discussionKinds.has(change.kind);
}
export const RequestBody = S.Struct({ revision: S.Int, change: Change });

export class RevisionConflict extends Error {
  constructor() {
    super("The workspace changed. Review the latest data and retry.");
  }
}

export function requireRevision(snapshot: Snapshot, expected: number): void {
  if (snapshot.revision !== expected) throw new RevisionConflict();
}

function apply(
  w: Workspace,
  c: Exclude<Change, { kind: "pipelineCheck" } | DiscussionChange>,
  now: number,
  nextRevision: number,
): Workspace {
  switch (c.kind) {
    case "conclusion": {
      const incident = w.incidents.find((i) => i.id === c.id);
      if (!incident) throw Error("Unknown incident.");
      if ((incident.conclusion?.revision ?? 0) !== c.baseline)
        throw Error(
          "The conclusion changed. Review the saved version before replacing it.",
        );
      const summary = conclusionText(c.conclusion);
      const entry = {
        at: now,
        text: summary
          ? "Investigation conclusion\n\n" + summary
          : "Investigation conclusion cleared.",
        ...(c.actor?.trim() ? { actor: c.actor.trim() } : {}),
      };
      return {
        ...w,
        incidents: w.incidents.map((i) =>
          i === incident
            ? {
                ...i,
                conclusion: { revision: nextRevision, value: c.conclusion },
                history: [entry, ...i.history],
              }
            : i,
        ),
      };
    }
    case "saveView": {
      const views = w.views ?? [],
        name = c.view.name.trim();
      if (!name || name.length > 64)
        throw Error("Use a view name between 1 and 64 characters.");
      if (
        views.some(
          (v) =>
            v.responder === c.view.responder &&
            v.page === c.view.page &&
            v.name.toLowerCase() === name.toLowerCase(),
        )
      )
        throw Error("A view with this name already exists.");
      return { ...w, views: [{ ...c.view, name, id: nextRevision }, ...views] };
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
          { ...finding, id: nextRevision, at: now, note: "" },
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
        c.actor?.trim(),
      );
    }
    case "observe":
      return ingest(w, c.observation, now);
    case "detection":
      return receiveDetection(w, c.detection, now);
    case "detectionEvidence":
      return appendDetectionEvidence(w, c, now);
    case "triage":
      if (
        !c.ids.length ||
        c.ids.some((id) => !w.incidents.some((i) => i.id === id))
      )
        throw Error("Select existing incidents.");
      if (c.patch.resolution && c.patch.status && c.patch.status !== "Resolved")
        throw Error("Only resolved incidents can have a resolution.");
      return triage(w, c.ids, c.patch, c.note.trim(), now, c.actor?.trim());
    case "toggleRule":
    case "implementation":
    case "review":
    case "rule":
      return applyRuleChange(w, c, { now, nextRevision });
  }
}
export function commit(
  snapshot: Snapshot,
  change: Change,
  now: number,
  exportSha256?: string,
): Snapshot {
  const revision = snapshot.revision + 1;
  if (isDiscussionChange(change)) {
    const w = snapshot.workspace;
    if (change.kind === "comment") {
      const { target } = change;
      if (target.kind === "incident") {
        if (!w.incidents.some((i) => i.id === target.id))
          throw Error("Unknown incident.");
      } else {
        const rules =
          target.version === null
            ? w.rules
            : versions(w, target.id).find((v) => v.number === target.version)
                ?.rules;
        if (!rules?.some((r) => r.id === target.id))
          throw Error("Unknown rule or version.");
      }
    }
    const threads = updateThreads(w.threads ?? [], change, revision, now);
    if (threads === w.threads) return snapshot;
    return {
      revision,
      checkRevision: checkRevision(snapshot),
      workspace: { ...w, threads },
    };
  }
  if (change.kind === "pipelineCheck") {
    if (!exportSha256)
      throw Error("The current export fingerprint is required.");
    const w = snapshot.workspace;
    const check = importCheck(
      change.json,
      change.id,
      pipelineSnapshot(w),
      exportSha256,
      now,
    );
    return {
      revision,
      workspace: { ...w, pipelineChecks: [check, ...(w.pipelineChecks ?? [])] },
    };
  }
  const workspace = apply(snapshot.workspace, change, now, revision);
  return workspace === snapshot.workspace ? snapshot : { revision, workspace };
}

export function affected(
  before: Workspace,
  after: Workspace,
): readonly Incident[] {
  const previous = new Map(before.incidents.map((i) => [i.id, i.ruleId]));
  return after.incidents.filter((i) => previous.get(i.id) !== i.ruleId);
}
