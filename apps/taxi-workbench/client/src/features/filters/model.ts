import { Schema } from "effect";
import type { scopeSearch } from "../../app/route";
export const FilterDraft = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  zip: Schema.String,
});
export const sameDraft = Schema.toEquivalence(FilterDraft);
export const Model = Schema.Struct({
  filterDraft: FilterDraft,
  submitted: Schema.Boolean,
});
export type Model = typeof Model.Type;

export const init = (filters: ReturnType<typeof scopeSearch> = {}): Model => ({
  submitted: false,
  filterDraft: {
    from: String(filters.from ?? ""),
    to: String(filters.to ?? ""),
    zip: String(filters.zip ?? ""),
  },
});
