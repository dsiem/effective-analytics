import { Schema } from "effect";
import { savedFilterSchemas } from "@effective-analytics/workbench-core/contracts";

export const maxTitleLength = 160;

export function makeEditor<F, N>(
  filters: Schema.Codec<F>,
  notice: Schema.Codec<N>,
  clearNotice: N,
) {
  const { SavedFilterInput } = savedFilterSchemas(filters);
  const Draft = Schema.Struct({
    ...SavedFilterInput.fields,
    title: Schema.String,
  });
  const Model = Schema.Struct({
    draft: Draft,
    sourceId: Schema.NullOr(Draft.fields.id),
    saving: Schema.Boolean,
    error: notice,
  });
  type State = typeof Model.Type;

  const edit = (
    { id, title, body, filters, version, visibility }: typeof Draft.Type,
    sourceId: string | null = version === null ? null : id,
  ): State => ({
    draft: { id, title, body, filters, version, visibility },
    sourceId,
    saving: false,
    error: clearNotice,
  });
  return {
    Model,
    Draft,
    create: (id: string, filters: F) =>
      edit({
        id,
        filters,
        title: "",
        body: "",
        visibility: "private",
        version: null,
      }),
    edit,
    change: (state: State, field: "title" | "body", value: string): State =>
      state.saving
        ? state
        : { ...state, draft: { ...state.draft, [field]: value } },
    submit: (state: State): State | null =>
      !state.saving && state.draft.title.trim()
        ? { ...state, saving: true, error: clearNotice }
        : null,
    reject: (state: State, error: N): State => ({
      ...state,
      saving: false,
      error,
    }),
  };
}
