import { Schema as S } from "effect";
import {
  Detection,
  DetectionEvidence,
  appendDetectionEvidence,
  receiveDetection,
} from "./intake.ts";
import { importCheck } from "./pipeline-evidence.ts";
import { pipelineSnapshot } from "./pipeline-export.ts";
import { upgradeRules } from "./legacy-rules.ts";
import { captureExample, recordCheck } from "./rule-examples.ts";
import { restoreDemoSamples } from "./seed.ts";
import { ConclusionEdit, conclusionText } from "./conclusion.ts";
import { DiscussionChange, updateThreads } from "./discussion.ts";
import {
  Workspace,
  ViewSpec,
  Finding,
  Rule,
  ReviewAction,
  RuleExampleInput,
  ReviewCheck,
  Implementation,
  LegacyRule,
  Observation,
  Status,
  Resolution,
  type Incident,
  Severity,
  ingest,
  lineage,
  publicationProblem,
  versions,
  report,
  triage,
} from "./domain.ts";

export const Snapshot = S.Struct({
  revision: S.Int,
  checkRevision: S.optionalKey(S.Int),
  workspace: Workspace,
});
export type Snapshot = typeof Snapshot.Type;

export function checkRevision(snapshot: Snapshot): number {
  return snapshot.checkRevision ?? snapshot.revision;
}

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
  S.Struct({
    kind: S.Literal("rule"),
    rule: Rule,
    example: S.optionalKey(RuleExampleInput),
  }),
  S.Struct({ kind: S.Literal("pipelineCheck"), id: S.String, json: S.String }),
  S.Struct({ kind: S.Literal("implementation"), ...Implementation.fields }),
  S.Struct({ kind: S.Literal("toggleRule"), id: S.String }),
  S.Struct({
    kind: S.Literal("review"),
    id: S.String,
    version: S.Int,
    action: ReviewAction,
    check: S.optionalKey(ReviewCheck),
    note: S.String,
    reviewer: S.String,
  }),
  S.Struct({
    kind: S.Literal("triage"),
    actor: S.optionalKey(S.String),
    ids: S.Array(S.String),
    patch: Patch,
    note: S.String,
  }),
]);
export type Change = typeof Change.Type;
export function isDiscussionChange(change: Change): change is DiscussionChange {
  return (
    change.kind === "comment" ||
    change.kind === "readMention" ||
    change.kind === "reply" ||
    change.kind === "resolveThread"
  );
}
export const RequestBody = S.Struct({ revision: S.Int, change: Change });

function withHistory(
  w: Workspace,
  history: NonNullable<Workspace["ruleHistory"]>[number],
): Workspace {
  return {
    ...w,
    ruleHistory: [
      ...(w.ruleHistory ?? []).filter(
        (entry) => entry.rootId !== history.rootId,
      ),
      history,
    ],
  };
}

function apply(
  w: Workspace,
  c: Exclude<Change, { kind: "pipelineCheck" } | DiscussionChange>,
  now: number,
  revision: number,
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
                conclusion: { revision: revision + 1, value: c.conclusion },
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
    case "toggleRule": {
      if (!w.rules.some((r) => r.id === c.id)) throw Error("Unknown rule.");
      return {
        ...w,
        rules: w.rules.map((r) =>
          r.id === c.id ? { ...r, enabled: !r.enabled } : r,
        ),
      };
    }
    case "implementation": {
      const { id, version } = c;
      const engineer = c.engineer.trim();
      if (!engineer) throw Error("Enter the engineer’s name.");
      const records = w.implementations ?? [];
      const current = records.findLast((r) => r.id === id);
      const release = c.release && {
        pipeline: c.release.pipeline.trim(),
        revision: c.release.revision.trim(),
        evidence: c.release.evidence.trim(),
      };
      if (release) {
        const published = versions(w, id).findLast((v) => v.published);
        if (
          published?.number !== version ||
          !published.rules.find((r) => r.id === id)?.referenceSql
        )
          throw Error(
            "Choose the current published version with reference SQL.",
          );
        if (!release.pipeline || !release.revision)
          throw Error("Identify the pipeline and its deployed revision.");
      } else if (!current?.release || current.version !== version) {
        throw Error("Only the current implementation can be withdrawn.");
      }
      return {
        ...w,
        implementations: [
          ...records,
          { id, version, engineer, release, at: now },
        ],
      };
    }
    case "review": {
      const root = lineage(w.rules, c.id)[0];
      if (!root) throw Error("Unknown rule.");
      const history = w.ruleHistory?.find((h) => h.rootId === root.id);
      if (!history || c.version !== history.past.length + 1)
        throw Error("Only the latest draft can be reviewed.");
      const previous = history.reviews.at(-1)?.action;
      if (
        c.action === "submit" ? previous !== undefined : previous !== "submit"
      )
        throw Error(
          "This review action is unavailable for the current version.",
        );
      const reviewer = c.reviewer.trim();
      const note = c.note.trim();
      if (c.action !== "submit" && !reviewer) throw Error("Enter a reviewer.");
      if (c.action === "changes" && !note)
        throw Error("Describe the requested changes.");
      if (c.action === "publish") {
        const problem = publicationProblem(versions(w, root.id).at(-1)!.rules);
        if (problem) throw Error(problem);
      }
      return withHistory(w, {
        ...history,
        reviews: [
          ...history.reviews,
          {
            action: c.action,
            reviewer,
            note,
            at: now,
            ...(c.check && { check: recordCheck(w, c.id, c.check) }),
          },
        ],
      });
    }
    case "rule": {
      const existing = w.rules.find((rule) => rule.id === c.rule.id);
      const r = {
        ...c.rule,
        name: c.rule.name.trim(),
        enabled: existing?.enabled ?? true,
      };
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
      const next = {
        ...w,
        rules: existing
          ? w.rules.map((x) => (x.id === r.id ? r : x))
          : [r, ...w.rules],
      };
      const root = lineage(next.rules, r.id)[0];
      if (!root) throw Error("Choose an existing parent rule.");
      const past = versions(w, root.id);
      const updated = withHistory(next, {
        rootId: root.id,
        past,
        at: now,
        reviews: [],
      });
      if (!c.example) return updated;
      const example = captureExample(
        w,
        c.example,
        r.id,
        past.length + 1,
        revision + 1,
        now,
      );
      return { ...updated, ruleExamples: [example, ...(w.ruleExamples ?? [])] };
    }
  }
}
export function commit(
  snapshot: Snapshot,
  change: Change,
  now: number,
  exportSha256?: string,
): Snapshot {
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
    const revision = snapshot.revision + 1;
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
      revision: snapshot.revision + 1,
      workspace: { ...w, pipelineChecks: [check, ...(w.pipelineChecks ?? [])] },
    };
  }
  const workspace = apply(snapshot.workspace, change, now, snapshot.revision);
  return workspace === snapshot.workspace
    ? snapshot
    : { revision: snapshot.revision + 1, workspace };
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
  if (
    typeof input === "object" &&
    input &&
    "workspace" in input &&
    typeof input.workspace === "object" &&
    input.workspace &&
    "rules" in input.workspace &&
    Array.isArray(input.workspace.rules) &&
    input.workspace.rules.length &&
    input.workspace.rules.every(
      (r) =>
        r &&
        typeof r === "object" &&
        !("description" in r) &&
        !("referenceSql" in r),
    )
  ) {
    const rules = upgradeRules(
      S.decodeUnknownSync(S.Array(LegacyRule))(input.workspace.rules),
    );
    input = { ...input, workspace: { ...input.workspace, rules } };
  }
  const snapshot = decode(input);
  return { ...snapshot, workspace: restoreDemoSamples(snapshot.workspace) };
}
