import { Schema as S } from "effect";
import { Workspace, LegacyRule } from "./domain.ts";
import { upgradeRules } from "./legacy-rules.ts";
import { restoreDemoSamples } from "./seed.ts";

export const Snapshot = S.Struct({
  revision: S.Int,
  checkRevision: S.optionalKey(S.Int),
  workspace: Workspace,
});
export type Snapshot = typeof Snapshot.Type;

export function checkRevision(snapshot: Snapshot): number {
  return snapshot.checkRevision ?? snapshot.revision;
}

const decode = S.decodeUnknownSync(Snapshot);
const rows = S.Array(S.Record(S.String, S.Unknown));
const isFlat = S.is(
  S.Struct({
    workspace: S.Struct({
      recent: S.optionalKey(S.Never),
      rules: rows,
      incidents: rows,
    }),
  }),
);
const hasConditionRules = S.is(
  S.Struct({
    workspace: S.Struct({
      rules: S.NonEmptyArray(
        S.Struct({
          description: S.optionalKey(S.Never),
          referenceSql: S.optionalKey(S.Never),
          ...LegacyRule.fields,
        }),
      ),
    }),
  }),
);

export function readSnapshot(input: unknown): Snapshot {
  if (isFlat(input)) {
    const { workspace } = input;
    input = {
      ...input,
      workspace: {
        ...workspace,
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
  if (hasConditionRules(input)) {
    input = {
      ...input,
      workspace: {
        ...input.workspace,
        rules: upgradeRules(input.workspace.rules),
      },
    };
  }
  const snapshot = decode(input);
  return { ...snapshot, workspace: restoreDemoSamples(snapshot.workspace) };
}
