import { Schema as S } from "effect";
import { Sample, Workspace } from "./domain";

export const ReferenceRequest = S.Struct({
  workspace: Workspace,
  id: S.NullOr(S.String),
  baseline: S.NullOr(S.Int),
  exampleId: S.optionalKey(S.Int),
});

export const TelemetryRequest = S.Struct({
  id: S.Int,
  revision: S.Int,
  events: S.Array(Sample),
  scope: S.Struct({
    start: S.Int,
    end: S.Int,
    device: S.String,
    version: S.String,
    signal: S.String,
    search: S.String,
  }),
});
export type TelemetryRequest = typeof TelemetryRequest.Type;

const group = S.Struct({ name: S.String, count: S.Int });
export const TelemetryResult = S.Struct({
  indices: S.Array(S.Int),
  devices: S.Array(group),
  versions: S.Array(group),
  plans: S.Array(
    S.Struct({ name: S.String, sql: S.String, details: S.String }),
  ),
});
export const TelemetryResponse = S.Union([
  S.Struct({ id: S.Int, result: TelemetryResult }),
  S.Struct({ id: S.Int, error: S.String }),
]);
