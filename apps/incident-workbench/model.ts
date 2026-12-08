import { Schema as S } from "effect";
import { UiSchema } from "effect/ui";
import * as Layout from "@dsiem/workbench-ui/frame-layout";
import * as Theme from "@dsiem/workbench-ui/frame-theme";
import { Change, Report, Patch, Snapshot } from "./changes";
import { Draft } from "./rule-editor";

export const Filters = S.Record(S.String, S.String);
export type Filters = typeof Filters.Type;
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
export const Model = S.Struct({
  layout: Layout.Model,
  theme: Theme.Model,
  snapshot: Snapshot,
  now: S.Number,
  path: S.String,
  filters: Filters,
  selected: S.Array(S.String),
  preview: S.NullOr(S.String),
  split: S.Boolean,
  filtering: S.Boolean,
  modal: S.NullOr(Modal),
  saving: S.Boolean,
  confirmingDiscard: S.Boolean,
  error: S.String,
  notice: S.NullOr(S.Struct({ text: S.String, ids: S.Array(S.String) })),
  offline: S.Boolean,
});
export type Model = typeof Model.Type;
export const M = UiSchema.TaggedEnum({
  Layout: { message: Layout.Message },
  Theme: { message: Theme.Message },
  Navigate: { hash: S.String },
  Filter: { filters: Filters },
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
  const [path, query] = hash.replace(/^#/, "").split("?");
  return {
    path: path || "inbox",
    filters:
      query !== undefined
        ? Object.fromEntries(new URLSearchParams(query))
        : !path || path === "inbox"
          ? { status: "Open" }
          : {},
  };
}
