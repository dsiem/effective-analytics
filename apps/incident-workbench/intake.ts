import { Schema as S } from "effect";
import {
  DetectionSource,
  lineage,
  nextNumber,
  versions,
  type Incident,
  type Workspace,
} from "./domain.ts";

const text = S.String.check(S.isPattern(/\S/));
export const Detection = S.Struct({
  ...DetectionSource.fields,
  ruleId: text,
  occurredAt: S.Int.check(
    S.isBetween({ minimum: 0, maximum: Date.UTC(10000, 0, 1) - 1 }),
  ),
  device: text,
  version: S.String,
  evidence: text,
});

export const DetectionEvidence = S.Struct({
  kind: S.Literal("detectionEvidence"),
  pipeline: DetectionSource.fields.pipeline,
  sourceId: DetectionSource.fields.sourceId,
  updateId: text.check(S.isTrimmed()),
  evidence: text,
});

function findDetection(
  workspace: Workspace,
  source: Pick<typeof DetectionSource.Type, "pipeline" | "sourceId">,
) {
  return workspace.incidents.find(
    (i) =>
      i.detection?.pipeline === source.pipeline &&
      i.detection.sourceId === source.sourceId,
  );
}

export function appendDetectionEvidence(
  workspace: Workspace,
  update: typeof DetectionEvidence.Type,
  now: number,
): Workspace {
  const ticket = findDetection(workspace, update);
  if (!ticket) throw Error("No detection matches this pipeline and source ID.");
  const previous = ticket.history.find(
    (entry) => entry.detectionUpdateId === update.updateId,
  );
  if (previous) {
    if (previous.text === update.evidence) return workspace;
    throw Error(
      `Update ID already used on ${ticket.id}. Use a new update ID for new evidence.`,
    );
  }
  const entry = {
    at: now,
    actor: update.pipeline,
    detectionUpdateId: update.updateId,
    text: update.evidence,
  };
  return {
    ...workspace,
    incidents: workspace.incidents.map((i) =>
      i === ticket ? { ...i, history: [entry, ...i.history] } : i,
    ),
  };
}

export function receiveDetection(
  workspace: Workspace,
  delivery: typeof Detection.Type,
  now: number,
): Workspace {
  const { ruleId, occurredAt, device, version, evidence, ...source } = delivery;
  const existing = findDetection(workspace, source);
  if (existing) {
    if (
      existing.detection?.jobRevision === source.jobRevision &&
      existing.detection.familyVersion === source.familyVersion &&
      existing.ruleId === ruleId &&
      existing.created === occurredAt &&
      existing.device === device &&
      existing.version === version &&
      existing.description === evidence
    )
      return workspace;
    throw Error(
      `This pipeline already used that source ID for ${existing.id} with different data. Send corrections with detectionEvidence.`,
    );
  }

  const family = versions(workspace, ruleId).find(
    (v) => v.number === source.familyVersion && v.published,
  );
  const rule = family?.rules.find((r) => r.id === ruleId);
  if (!rule?.referenceSql)
    throw Error(
      "Choose a rule with reference SQL in the stated published family version.",
    );
  if (lineage(workspace.rules, ruleId).some((r) => !r.enabled))
    throw Error("This rule or one of its parents is paused.");

  const incident: Incident = {
    id: `INC-${nextNumber(workspace.incidents)}`,
    detection: source,
    ruleId,
    title: rule.name,
    description: evidence,
    created: occurredAt,
    device,
    version,
    severity: rule.severity,
    owner: "",
    status: rule.autoResolve ? "Resolved" : "New",
    resolution: rule.autoResolve,
    history: [
      {
        at: now,
        text: [
          `Received external detection ${source.sourceId} from ${source.pipeline} (revision ${source.jobRevision}).`,
          `Rule ${ruleId}, family v${source.familyVersion}.`,
          ...(rule.autoResolve
            ? [`Automatically resolved as ${rule.autoResolve}.`]
            : []),
        ].join(" "),
      },
    ],
  };
  return { ...workspace, incidents: [incident, ...workspace.incidents] };
}
