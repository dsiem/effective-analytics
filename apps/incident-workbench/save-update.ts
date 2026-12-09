import { Record } from "effect";
import type { DiscussionChange } from "./discussion";
import { Workbench } from "./workbench";
import {
  persist,
  Save,
  RememberFilters,
  FocusContext,
} from "./workbench-effects";
import { ruleLocation, ruleListFilters } from "./rule-workspace";
import {
  affected,
  checkRevision,
  isDiscussionChange,
  type Change,
} from "./changes";
import type { DraftState } from "./drafts";

function noticeText(
  change: Exclude<
    Change,
    DiscussionChange | { kind: "pipelineCheck" | "saveView" | "removeView" }
  >,
  affectedCount: number,
): string {
  switch (change.kind) {
    case "conclusion":
      return "Investigation conclusion saved.";
    case "pin":
      return "Saved to the evidence trail.";
    case "unpin":
      return "Evidence removed.";
    case "annotate":
      return "Interpretation saved.";
    case "rule":
      return "Draft saved. Review the rule family before publication.";
    case "review":
      return {
        submit: "Submitted for review.",
        changes: "Changes requested.",
        publish: "Rule family published.",
      }[change.action];
    case "implementation":
      return change.release
        ? "Implementation recorded."
        : "Implementation withdrawn.";
    case "toggleRule":
      return "Demo detection updated.";
    case "triage":
      return `Updated ${change.ids.length} incident${change.ids.length === 1 ? "" : "s"}.`;
    case "report":
      return "Incident created.";
    case "observe":
      return affectedCount
        ? "Matching incidents updated."
        : "Observation recorded. No incidents changed.";
    case "detection":
      return "Detection recorded.";
    case "detectionEvidence":
      return "Detection evidence recorded.";
  }
}

function remainingDrafts(
  state: DraftState,
  change: Change,
  ticketKey: string | null,
): Partial<DraftState> | undefined {
  if (ticketKey)
    return { ticketDrafts: Record.remove(state.ticketDrafts, ticketKey) };
  if (change.kind === "conclusion")
    return {
      conclusionDrafts: Record.remove(state.conclusionDrafts, change.id),
    };
  if (change.kind !== "unpin" && change.kind !== "annotate") return undefined;
  const key = String(change.id);
  if (change.kind === "annotate" && state.drafts[key] !== change.note) {
    if (state.drafts[key] === undefined) return undefined;
    return { draftBases: { ...state.draftBases, [key]: change.note } };
  }
  return {
    drafts: Record.remove(state.drafts, key),
    draftBases: Record.remove(state.draftBases, key),
  };
}

export const saveUpdates = {
  Offline: Workbench.update("Offline", ($) => {
    return $.evolve({ offline: true });
  }),
  Refresh: Workbench.update("Refresh", ($, msg) => {
    const m = $.model;
    const refreshed = $.evolve({ now: msg.now, offline: false });
    if (m.saving || m.modal || msg.snapshot.revision <= m.snapshot.revision)
      return refreshed;
    return refreshed.evolve({
      snapshot: msg.snapshot,
      ...(checkRevision(msg.snapshot) !== checkRevision(m.snapshot) && {
        selected: [],
        reviewNote: "",
      }),
    });
  }),
  Save: Workbench.update("Save", ($, msg) => {
    const m = $.model;
    if (m.saving) return m;
    const { change } = msg;
    return $.evolve({
      saving: true,
      error: "",
      ...(change.kind === "conclusion" ? { conclusionError: null } : {}),
    }).run(
      Save.make({
        revision: m.snapshot.revision,
        ruleKey: change.kind === "rule" ? ruleLocation(m).key : null,
        draftKey: msg.draftKey ?? null,
        change:
          change.kind === "triage" ||
          change.kind === "report" ||
          change.kind === "conclusion"
            ? { ...change, actor: m.responder }
            : change,
      }),
    );
  }),
  Failed: Workbench.update("Failed", ($, msg) => {
    const m = $.model;
    return $.evolve({
      saving: false,
      error: msg.conclusionId ? "" : msg.error,
      ...(msg.conclusionId
        ? { conclusionError: { id: msg.conclusionId, text: msg.error } }
        : {}),
      snapshot: msg.latest ?? m.snapshot,
      selected: msg.latest ? [] : m.selected,
    });
  }),
  Saved: Workbench.update("Saved", ($, msg) => {
    const m = $.model;
    const { snapshot, change } = msg;
    const saved = $.evolve({
      snapshot,
      saving: false,
      error: "",
      notice: null,
    });
    if (isDiscussionChange(change)) {
      const commentDrafts = { ...m.commentDrafts };
      if (change.kind === "comment" || change.kind === "reply") {
        const key =
          change.kind === "reply"
            ? "reply:" + change.thread
            : change.target.kind + ":" + change.target.id;
        if (commentDrafts[key]?.trim() === change.text.trim()) {
          delete commentDrafts[key];
          if (change.kind === "reply")
            delete commentDrafts["expanded:" + change.thread];
        }
        if (change.kind === "comment" && change.target.kind === "incident")
          delete commentDrafts["activity:" + change.target.id];
      }
      const discussion = saved.evolve({ commentDrafts });
      if (
        change.kind === "comment" &&
        change.target.kind === "rule" &&
        m.path === "rule/" + change.target.id &&
        m.filters.fromComment
      ) {
        const filters = { ...m.filters };
        delete filters.fromComment;
        return discussion
          .evolve({ filters })
          .run(RememberFilters.make({ path: m.path, filters }));
      }
      return discussion;
    }
    if (change.kind === "pipelineCheck")
      return saved.evolve({
        checkerJson: "",
        notice: {
          text: "Checker results imported. Release reports are unchanged.",
          ids: [],
          evidence: false,
        },
      });
    if (change.kind === "saveView" || change.kind === "removeView")
      return saved.evolve({ pinName: null });
    const ids =
      change.kind === "observe" || change.kind === "report"
        ? affected(m.snapshot.workspace, snapshot.workspace).map((i) => i.id)
        : [];
    const showAll = change.kind === "report" && m.path === "inbox";
    const showConclusion =
      change.kind === "conclusion" &&
      m.filters.incident === change.id &&
      m.contextPanel?.kind === "conclusion";
    const draftState = remainingDrafts(m, change, msg.draftKey);
    const step = saved
      .evolve({
        ...draftState,
        releaseForm: null,
        reviewNote: "",
        now: Date.now(),
        notice: {
          text: noticeText(change, ids.length),
          ids,
          evidence:
            change.kind === "pin" &&
            m.path === "telemetry" &&
            (m.filters.incident ?? "") === change.finding.incident,
        },
        modal: null,
        selected: [],
        confirmingDiscard: null,
        ...(showConclusion
          ? { contextPanel: { kind: "conclusion", editing: false } }
          : {}),
        ...(showAll
          ? {
              filters: {},
              split: true,
              details: ids[0] ? { id: ids[0] } : null,
            }
          : {}),
      })
      .run(
        ...(draftState ? [persist({ ...m, ...draftState })] : []),
        ...(showConclusion
          ? [FocusContext.make({ id: "conclusion-heading" })]
          : []),
      );
    if (change.kind === "rule") {
      const edits = msg.ruleKey
        ? Record.remove(m.ruleEdits, msg.ruleKey)
        : m.ruleEdits;
      const current = ruleLocation(m);
      if (!current.editing || current.key !== msg.ruleKey)
        return step.evolve({ ruleEdits: edits });
      const target = {
        path: "rule/" + change.rule.id,
        filters: {
          ...ruleListFilters(m.filters),
          ...(change.example ? { view: "review" } : {}),
        },
      };
      return step
        .evolve({ ...target, ruleEdits: edits, referenceRun: null })
        .run(RememberFilters.make({ ...target, top: true }));
    }
    return showAll
      ? step.run(RememberFilters.make({ path: "inbox", filters: {} }))
      : step;
  }),
};
