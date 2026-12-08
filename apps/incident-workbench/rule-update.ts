import { Workbench } from "./workbench";
import { ExportRules, RememberFilters, RevealRow } from "./workbench-effects";
import { checkRevision } from "./changes";
import { familyNumber, ruleLocation, ruleListFilters } from "./rule-workspace";
import { study } from "./study";
import { prepareExample } from "./rule-example-editor";
import { newRule } from "./editor-drafts";

export const ruleUpdates = {
  StartDefinition: Workbench.update("StartDefinition", ($, msg) => {
    const m = $.model;
    if (m.saving) return m;
    const { id } = msg;
    const w = m.snapshot.workspace;
    const target = {
      path: id ? "rule/" + id : "rules",
      filters: { view: "edit" },
    };
    const { key } = ruleLocation(target);
    const previous = m.ruleEdits[key];
    const draft = previous?.draft ?? newRule(w.rules.find((r) => r.id === id));

    if (draft.example)
      return $.evolve({
        ...target,
        referenceRun: null,
        error:
          "This draft already has an investigation example. Save or detach it before adding another.",
      }).run(RememberFilters.make({ ...target, top: true, push: true }));
    const input = prepareExample(m, study(w, m.filters));
    const edited = {
      ...draft,
      description: draft.description || input.name,
      example: { input, offset: 0 },
    };
    return $.evolve({
      ...target,
      ruleEdits: {
        ...m.ruleEdits,
        [key]: {
          draft: edited,
          version: previous?.version ?? familyNumber(w, id),
        },
      },
      referenceRun: null,
      notice: null,
      error: "",
    }).run(RememberFilters.make({ ...target, top: true, push: true }));
  }),
  EditDefinition: Workbench.update("EditDefinition", ($, msg) => {
    const m = $.model;
    if (m.saving) return m;
    const { key, id } = ruleLocation(m);
    const previous = m.ruleEdits[key];
    const version =
      previous && previous.draft.parentId === msg.draft.parentId
        ? previous.version
        : familyNumber(m.snapshot.workspace, id || msg.draft.parentId || "");
    return $.evolve({
      ruleEdits: { ...m.ruleEdits, [key]: { draft: msg.draft, version } },
      referenceRun: null,
      error: "",
    });
  }),
  CancelDefinition: Workbench.update("CancelDefinition", ($) => {
    const m = $.model;
    const { key, id, parent } = ruleLocation(m);
    const edits = { ...m.ruleEdits };
    delete edits[key];
    const target = {
      path: id || parent ? "rule/" + (id || parent) : "rules",
      filters: ruleListFilters(m.filters),
    };
    return $.evolve({
      ...target,
      ruleEdits: edits,
      referenceRun: null,
      error: "",
    }).run(RememberFilters.make({ ...target, top: true }));
  }),
  ShowReviewCheck: Workbench.update("ShowReviewCheck", ($, msg) => {
    return $.evolve({ openReviewCheck: msg.key });
  }),
  CloseChecks: Workbench.update("CloseChecks", ($) => {
    return $.evolve({ referenceRun: null });
  }),
  PreviewDefinition: Workbench.update("PreviewDefinition", ($, msg) => {
    const m = $.model;
    return $.evolve({
      referenceRun: {
        revision: checkRevision(m.snapshot),
        id: msg.rule.id,
        baseline: null,
        candidate: msg.rule,
        outcome: null,
      },
    });
  }),
  ReleaseInput: Workbench.update("ReleaseInput", ($, msg) => {
    return $.evolve({ releaseForm: msg.form });
  }),
  CheckerInput: Workbench.update("CheckerInput", ($, msg) => {
    return $.evolve({ checkerJson: msg.json, error: "" });
  }),
  Fingerprinted: Workbench.update("Fingerprinted", ($, msg) => {
    const m = $.model;
    return msg.revision === m.snapshot.revision
      ? $.evolve({
          fingerprint: { revision: msg.revision, hash: msg.hash },
        })
      : m;
  }),
  ExportRules: Workbench.update("ExportRules", ($) => {
    const m = $.model;
    return $.evolve({}).run(ExportRules.make({ snapshot: m.snapshot }));
  }),
  ReviewInput: Workbench.update("ReviewInput", ($, msg) => {
    return $.evolve({
      reviewer: msg.reviewer,
      reviewNote: msg.reviewNote,
    });
  }),
  RunReferences: Workbench.update("RunReferences", ($, msg) => {
    const m = $.model;
    return $.evolve({
      referenceRun: {
        revision: checkRevision(m.snapshot),
        id: msg.id,
        baseline: msg.baseline,
        ...(msg.exampleId !== undefined && { exampleId: msg.exampleId }),
        outcome: null,
      },
    });
  }),
  ReferencesDone: Workbench.update("ReferencesDone", ($, msg) => {
    const m = $.model;
    return m.referenceRun?.revision === msg.revision &&
      m.referenceRun.id === msg.id &&
      m.referenceRun.exampleId === msg.exampleId &&
      m.referenceRun.baseline === msg.baseline
      ? $.evolve({
          referenceRun: { ...m.referenceRun, outcome: msg.outcome },
        }).run(RevealRow.make({ id: "reference-results" }))
      : m;
  }),
};
