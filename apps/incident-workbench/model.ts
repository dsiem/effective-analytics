import { Schema as S } from "effect";
import { HypothesisId } from "./hypotheses";
import { TelemetryResult } from "./worker-protocol";
import { UiSchema } from "effect/ui";
import * as Layout from "@dsiem/workbench-ui/frame-layout";
import * as Theme from "@dsiem/workbench-ui/frame-theme";
import { Change, Snapshot } from "./changes";
import { Finding, Rule, Release, responders } from "./domain";
import { Outcome } from "./rule-results";
import { RuleDraft, ObservationDraft } from "./editor-drafts";
import { DraftState, TicketDraft } from "./drafts";
import { ConclusionEdit } from "./conclusion";

export const Filters = S.Record(S.String, S.String);
export type Filters = typeof Filters.Type;
const ScopeMenu = S.Literals(["filters", "time"]);
const ContextPanel = S.Union([
  S.Struct({ kind: S.Literal("related"), preview: S.NullOr(S.String) }),
  S.Struct({ kind: S.Literal("conclusion"), editing: S.Boolean }),
]);
export const Destination = S.Literals([
  "panel",
  "finder",
  "inspector",
  "leads",
]);
const Modal = S.Union([ObservationDraft, TicketDraft]);
const answer = S.Struct({
  key: S.String,
  outcome: S.Union([TelemetryResult, S.String]),
});
const ReleaseForm = S.Struct({
  reports: S.Int,
  version: S.Int,
  engineer: S.String,
  ...Release.fields,
});
export const Model = S.Struct({
  responder: S.Literals(responders),
  commentDrafts: S.Record(S.String, S.String),
  pinName: S.NullOr(S.String),
  layout: Layout.Model,
  theme: Theme.Model,
  snapshot: Snapshot,
  now: S.Number,
  path: S.String,
  investigation: S.NullOr(answer),
  ruleEdits: S.Record(S.String, S.Struct({ draft: RuleDraft, version: S.Int })),
  releaseForm: S.NullOr(ReleaseForm),
  checkerJson: S.String,
  fingerprint: S.NullOr(S.Struct({ revision: S.Int, hash: S.String })),
  reviewNote: S.String,
  openReviewCheck: S.NullOr(S.String),
  referenceRun: S.NullOr(
    S.Struct({
      revision: S.Int,
      id: S.NullOr(S.String),
      candidate: S.optionalKey(Rule),
      exampleId: S.optionalKey(S.Int),
      baseline: S.NullOr(S.Int),
      outcome: S.NullOr(Outcome),
    }),
  ),
  back: S.Array(Filters),
  checks: S.Record(S.String, Finding),
  ...DraftState.fields,
  scopeMenu: S.NullOr(ScopeMenu),
  contextPanel: S.NullOr(ContextPanel),
  conclusionError: S.NullOr(S.Struct({ id: S.String, text: S.String })),
  visibleEvents: S.Int,
  attempt: S.Int,
  filters: Filters,
  selected: S.Array(S.String),
  details: S.NullOr(
    S.Struct({ id: S.String, source: S.optionalKey(S.String) }),
  ),
  split: S.Boolean,
  collapsedGroups: S.Array(S.String),
  filtering: S.Boolean,
  modal: S.NullOr(Modal),
  saving: S.Boolean,
  confirmingDiscard: S.NullOr(S.String),
  error: S.String,
  notice: S.NullOr(
    S.Struct({
      text: S.String,
      ids: S.Array(S.String),
      evidence: S.Boolean,
    }),
  ),
  offline: S.Boolean,
});
export type Model = typeof Model.Type;
export const M = UiSchema.TaggedEnum({
  CommentDraft: { key: S.String, text: S.String },
  Responder: { name: S.String },
  SetGroupsCollapsed: { groups: S.Array(S.String), collapsed: S.Boolean },
  NameView: { name: S.NullOr(S.String) },
  Layout: { message: Layout.Message },
  Theme: { message: Theme.Message },
  Navigate: { hash: S.String },
  Study: {
    filters: Filters,
    replace: S.Boolean,
    destination: S.optionalKey(Destination),
  },
  ShowScope: { menu: ScopeMenu, open: S.Boolean },
  ShowContext: {
    panel: S.NullOr(ContextPanel),
    focus: S.optionalKey(S.String),
  },
  EditConclusion: {
    id: S.String,
    draft: S.NullOr(ConclusionEdit),
    discard: S.optionalKey(S.Boolean),
  },
  Undo: {},
  RunCheck: { id: HypothesisId },
  TogglePin: { id: S.Int },
  DraftNote: { id: S.String, note: S.String },
  DiscardPinNote: { id: S.String },
  EditTicket: { draft: TicketDraft, recovered: S.optionalKey(S.String) },
  DiscardTicket: { draft: TicketDraft },
  RebaseTicket: { draft: TicketDraft },
  ResolveEvidence: { draft: TicketDraft, regenerate: S.Boolean },
  DraftStorageFailed: {},
  DraftStored: {},
  Filter: { filters: Filters, keepSelection: S.optionalKey(S.Boolean) },
  Investigated: { answer },
  ReleaseInput: { form: S.NullOr(ReleaseForm) },
  ExportRules: {},
  CheckerInput: { json: S.String },
  Fingerprinted: { revision: S.Int, hash: S.String },
  ReviewInput: { reviewNote: S.String },
  StartDefinition: { id: S.String },
  EditDefinition: { draft: RuleDraft },
  CancelDefinition: {},
  CloseChecks: {},
  ShowReviewCheck: { key: S.NullOr(S.String) },
  PreviewDefinition: { rule: Rule },
  RunReferences: {
    id: S.NullOr(S.String),
    baseline: S.NullOr(S.Int),
    exampleId: S.optionalKey(S.Int),
  },
  ReferencesDone: {
    exampleId: S.optionalKey(S.Int),
    revision: S.Int,
    id: S.NullOr(S.String),
    baseline: S.NullOr(S.Int),
    outcome: Outcome,
  },
  MoreEvents: {},
  Retry: {},
  ShowDetails: { id: S.String, expand: S.optionalKey(S.String) },
  ToggleDetails: {},
  ShowFilters: { open: S.Boolean },
  Select: { ids: S.Array(S.String) },
  ConfirmDiscard: { key: S.NullOr(S.String) },
  Open: { modal: S.NullOr(Modal) },
  Save: { change: Change, draftKey: S.optionalKey(S.String) },
  Saved: {
    snapshot: Snapshot,
    change: Change,
    draftKey: S.NullOr(S.String),
    ruleKey: S.NullOr(S.String),
  },
  Failed: {
    error: S.String,
    latest: S.NullOr(Snapshot),
    conclusionId: S.optionalKey(S.String),
  },
  Refresh: { snapshot: Snapshot, now: S.Number },
  Offline: {},
  Dismiss: {},
});
export type Msg = typeof M.Type;
export function route(hash: string) {
  const [path, query] = hash.replace(/^#/, "").split(/\?(.*)/s);
  const params = new URLSearchParams(query);
  const filters = Object.fromEntries(params);
  if (path === "telemetry") {
    if (params.has("tab")) return { path: "observations", filters };
    if (!filters.incident || filters.start === "1")
      return { path: "inbox", filters: { status: "Open" } };
  }
  return {
    path: path || "dashboard",
    filters:
      path === "inbox" && query === undefined ? { status: "Open" } : filters,
  };
}

export const investigationLink = (filters: Filters) =>
  "#telemetry?" + new URLSearchParams(filters);

export const incidentLink = (incident: string, inbox?: Filters) =>
  investigationLink({
    incident,
    ...(inbox ? { inbox: new URLSearchParams(inbox).toString() } : {}),
  });
