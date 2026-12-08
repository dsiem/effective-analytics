import { Schema } from "effect";
import { telemetry, versions, type Workspace } from "./domain.ts";

const ObservationRow = Schema.Struct({
  id: Schema.Int,
  at_ms: Schema.Finite,
  device: Schema.String,
  version: Schema.String,
  metric: Schema.NullOr(Schema.String),
  value: Schema.NullOr(Schema.Finite),
  previous: Schema.NullOr(Schema.Finite),
  line: Schema.NullOr(Schema.String),
});

export const PipelineSnapshot = Schema.Struct({
  format: Schema.Literal("incident-pipeline-v1"),
  rules: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      familyId: Schema.String,
      familyVersion: Schema.Int,
      parentId: Schema.NullOr(Schema.String),
      referenceSql: Schema.String,
    }),
  ),
  observations: Schema.Array(ObservationRow),
});
export type PipelineSnapshot = typeof PipelineSnapshot.Type;

export function observationRows(samples: ReturnType<typeof telemetry>) {
  return samples.map(({ at, observation }, id) => {
    const { device, version, signal } = observation;
    return {
      id,
      at_ms: at,
      device,
      version,
      metric: signal.kind === "metric" ? signal.metric : null,
      value: signal.kind === "metric" ? signal.value : null,
      previous: signal.kind === "metric" ? signal.previous : null,
      line: signal.kind === "log" ? signal.line : null,
    };
  });
}

export function pipelineSnapshot(workspace: Workspace): PipelineSnapshot {
  const rules = workspace.rules
    .filter((rule) => rule.parentId === null)
    .flatMap((root) => {
      const published = versions(workspace, root.id).findLast(
        (version) => version.published,
      );
      return (
        published?.rules.flatMap((rule) =>
          rule.referenceSql?.trim()
            ? [
                {
                  id: rule.id,
                  name: rule.name,
                  familyId: root.id,
                  familyVersion: published.number,
                  parentId: rule.parentId,
                  referenceSql: rule.referenceSql,
                },
              ]
            : [],
        ) ?? []
      );
    });
  return {
    format: "incident-pipeline-v1",
    rules,
    observations: observationRows(telemetry(workspace)),
  };
}

export function pipelineExport(workspace: Workspace): string {
  return JSON.stringify(pipelineSnapshot(workspace), null, 2) + "\n";
}

export async function exportFingerprint(workspace: Workspace) {
  const bytes = new TextEncoder().encode(pipelineExport(workspace));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
