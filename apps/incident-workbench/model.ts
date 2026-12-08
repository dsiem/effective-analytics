import { Schema as S } from "effect";
import { UiSchema } from "effect/ui";
import * as Layout from "@dsiem/workbench-ui/frame-layout";
import * as Theme from "@dsiem/workbench-ui/frame-theme";
import { Change, Report, Patch, Snapshot } from "./changes";
import { Finding, Rule, Release } from "./domain";
import { Outcome } from "./rule-results";
import { Draft } from "./rule-editor";

export const Filters = S.Record(S.String, S.String);
export type Filters = typeof Filters.Type;
export const Destination = S.Literals([
  "panel",
  "finder",
  "inspector",
  "leads",
]);
const Modal = S.Union([
  S.Struct({ kind: S.Literal("editor"), draft: Draft }),
  S.Struct({ kind: S.Literal("report"), fields: Report }),
  S.Struct({
    kind: S.Literal("triage"),
    ids: S.Array(S.String),
    patch: Patch,
    note: S.String,
  }),
]);
export type Modal = typeof Modal.Type;
const group = S.Struct({ name: S.String, count: S.Int });
const result = S.Struct({
  indices: S.Array(S.Int),
  devices: S.Array(group),
  versions: S.Array(group),
  plans: S.Array(
    S.Struct({ name: S.String, sql: S.String, details: S.String }),
  ),
});
const answer = S.Struct({
  key: S.String,
  outcome: S.Union([result, S.String]),
});
const ReleaseForm = S.Struct({
  reports: S.Int,
  version: S.Int,
  engineer: S.String,
  ...Release.fields,
});
export const Model = S.Struct({
  layout: Layout.Model,
  theme: Theme.Model,
  snapshot: Snapshot,
  now: S.Number,
  path: S.String,
  investigation: S.NullOr(answer),
  ruleEdits: S.Record(S.String, S.Struct({ draft: Draft, version: S.Int })),
  releaseForm: S.NullOr(ReleaseForm),
  reviewer: S.String,
  reviewNote: S.String,
  referenceRun: S.NullOr(
    S.Struct({
      revision: S.Int,
      id: S.NullOr(S.String),
      candidate: S.optionalKey(Rule),
      baseline: S.NullOr(S.Int),
      outcome: S.NullOr(Outcome),
    }),
  ),
  back: S.Array(Filters),
  checks: S.Record(S.String, Finding),
  drafts: Filters,
  omittedPins: S.Array(S.Int),
  scopeOpen: S.Boolean,
  scopeSearch: S.String,
  viewName: S.String,
  visibleEvents: S.Int,
  attempt: S.Int,
  filters: Filters,
  selected: S.Array(S.String),
  preview: S.NullOr(S.String),
  split: S.Boolean,
  filtering: S.Boolean,
  modal: S.NullOr(Modal),
  saving: S.Boolean,
  savingRuleKey: S.NullOr(S.String),
  confirmingDiscard: S.Boolean,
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
  Layout: { message: Layout.Message },
  Theme: { message: Theme.Message },
  Navigate: { hash: S.String },
  Study: {
    filters: Filters,
    replace: S.Boolean,
    destination: S.optionalKey(Destination),
  },
  ToggleScope: {},
  ScopeSearch: { text: S.String },
  ViewName: { name: S.String },
  Undo: {},
  RunCheck: { id: S.Literals(["pool", "cpu", "upstream"]) },
  ToggleHandoffPin: { id: S.Int },
  DraftNote: { id: S.String, note: S.String },
  Filter: { filters: Filters, keepSelection: S.optionalKey(S.Boolean) },
  Investigated: { answer },
  ReleaseInput: { form: S.NullOr(ReleaseForm) },
  ExportRules: {},
  ReviewInput: { reviewer: S.String, reviewNote: S.String },
  EditDefinition: { draft: Draft },
  CancelDefinition: {},
  CloseChecks: {},
  PreviewDefinition: { rule: Rule },
  RunReferences: { id: S.NullOr(S.String), baseline: S.NullOr(S.Int) },
  ReferencesDone: {
    revision: S.Int,
    id: S.NullOr(S.String),
    baseline: S.NullOr(S.Int),
    outcome: Outcome,
  },
  MoreEvents: {},
  Retry: {},
  Preview: { id: S.String },
  TogglePreview: {},
  ToggleFilters: {},
  Select: { ids: S.Array(S.String) },
  ConfirmDiscard: { show: S.Boolean },
  Open: { modal: S.NullOr(Modal) },
  Save: { change: Change },
  Saved: { snapshot: Snapshot, change: Change },
  Failed: { error: S.String, latest: S.NullOr(Snapshot) },
  Refresh: { snapshot: Snapshot, now: S.Number },
  Offline: {},
  Dismiss: {},
});
export type Msg = typeof M.Type;
export function route(hash: string) {
  const [path, query] = hash.replace(/^#/, "").split(/\?(.*)/s);
  return {
    path:
      path === "telemetry" && query && new URLSearchParams(query).has("tab")
        ? "observations"
        : path || "inbox",
    filters:
      query !== undefined
        ? Object.fromEntries(new URLSearchParams(query))
        : !path || path === "inbox"
          ? { status: "Open" }
          : {},
  };
}

export const investigationLink = (filters: Filters) =>
  "#telemetry?" + new URLSearchParams(filters);
export const incidentLink = (incident: string, inbox?: Filters) =>
  investigationLink({
    incident,
    ...(inbox ? { inbox: new URLSearchParams(inbox).toString() } : {}),
  });
