import { Schema as S } from "effect";
import {
  Implementation,
  ReviewAction,
  ReviewCheck,
  Rule,
  RuleExampleInput,
  lineage,
  publicationProblem,
  versions,
  type Workspace,
} from "./domain.ts";
import { captureExample, recordCheck } from "./rule-examples.ts";

export const RuleChange = S.Union([
  S.Struct({
    kind: S.Literal("rule"),
    rule: Rule,
    example: S.optionalKey(RuleExampleInput),
  }),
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
]);
type RuleChange = typeof RuleChange.Type;

function withHistory(
  workspace: Workspace,
  history: NonNullable<Workspace["ruleHistory"]>[number],
): Workspace {
  return {
    ...workspace,
    ruleHistory: [
      ...(workspace.ruleHistory ?? []).filter(
        (entry) => entry.rootId !== history.rootId,
      ),
      history,
    ],
  };
}

export function applyRuleChange(
  workspace: Workspace,
  change: RuleChange,
  {
    now,
    nextRevision,
  }: { readonly now: number; readonly nextRevision: number },
): Workspace {
  switch (change.kind) {
    case "toggleRule": {
      if (!workspace.rules.some((r) => r.id === change.id))
        throw Error("Unknown rule.");
      return {
        ...workspace,
        rules: workspace.rules.map((r) =>
          r.id === change.id ? { ...r, enabled: !r.enabled } : r,
        ),
      };
    }
    case "implementation": {
      const { id, version } = change;
      const engineer = change.engineer.trim();
      if (!engineer) throw Error("Enter the engineer’s name.");
      const records = workspace.implementations ?? [];
      const current = records.findLast((r) => r.id === id);
      const release = change.release && {
        pipeline: change.release.pipeline.trim(),
        revision: change.release.revision.trim(),
        evidence: change.release.evidence.trim(),
      };
      if (release) {
        const published = versions(workspace, id).findLast((v) => v.published);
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
        ...workspace,
        implementations: [
          ...records,
          { id, version, engineer, release, at: now },
        ],
      };
    }
    case "review": {
      const root = lineage(workspace.rules, change.id)[0];
      if (!root) throw Error("Unknown rule.");
      const history = workspace.ruleHistory?.find((h) => h.rootId === root.id);
      if (!history || change.version !== history.past.length + 1)
        throw Error("Only the latest draft can be reviewed.");
      const previous = history.reviews.at(-1)?.action;
      if (
        change.action === "submit"
          ? previous !== undefined
          : previous !== "submit"
      )
        throw Error(
          "This review action is unavailable for the current version.",
        );
      const reviewer = change.reviewer.trim();
      const note = change.note.trim();
      if (change.action !== "submit" && !reviewer)
        throw Error("Enter a reviewer.");
      if (change.action === "changes" && !note)
        throw Error("Describe the requested changes.");
      if (change.action === "publish") {
        const problem = publicationProblem(root);
        if (problem) throw Error(problem);
      }
      return withHistory(workspace, {
        ...history,
        reviews: [
          ...history.reviews,
          {
            action: change.action,
            reviewer,
            note,
            at: now,
            ...(change.check && {
              check: recordCheck(workspace, change.id, change.check),
            }),
          },
        ],
      });
    }
    case "rule": {
      const existing = workspace.rules.find(
        (item) => item.id === change.rule.id,
      );
      const rule = {
        ...change.rule,
        name: change.rule.name.trim(),
        enabled: existing?.enabled ?? true,
      };
      if (existing && existing.parentId !== rule.parentId)
        throw Error("An existing rule cannot change parents.");
      const rootId =
        rule.parentId === null
          ? rule.id
          : lineage(workspace.rules, rule.parentId)[0]?.id;
      if (rootId === undefined) throw Error("Choose an existing parent rule.");
      if (
        !/^[a-zA-Z0-9_-]+$/.test(rule.id) ||
        rule.id === "manual" ||
        !rule.name
      )
        throw Error("Invalid rule ID or name.");
      if (
        workspace.rules.some(
          (other) =>
            other.id !== rule.id &&
            other.name.toLowerCase() === rule.name.toLowerCase(),
        )
      )
        throw Error("Choose a unique rule name.");
      const next = {
        ...workspace,
        rules: existing
          ? workspace.rules.map((x) => (x.id === rule.id ? rule : x))
          : [rule, ...workspace.rules],
      };
      const past = versions(workspace, rootId);
      const updated = withHistory(next, {
        rootId,
        past,
        at: now,
        reviews: [],
      });
      if (!change.example) return updated;
      const example = captureExample(
        workspace,
        change.example,
        rule.id,
        past.length + 1,
        nextRevision,
        now,
      );
      return {
        ...updated,
        ruleExamples: [example, ...(workspace.ruleExamples ?? [])],
      };
    }
  }
}
