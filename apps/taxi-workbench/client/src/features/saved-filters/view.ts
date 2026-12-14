import {
  type Filters,
  sameFilters,
} from "@effective-analytics/taxi-contracts/filters";
import { savedFilterBrowser } from "./browser-view";
import type { Model } from "./model";
import { appliedFilter } from "./selection";
import type { Html } from "effect/ui/html";
type H = Html.H<import("../filters/toolbar-message").ToolbarMessage>;

import { AsyncResult } from "effect/reactivity";
import { Option } from "effect";
import type { SavedFilterResults } from "./workflow";
type PickerInputs = {
  readonly results: SavedFilterResults;
  readonly filters: Filters;
  readonly canSave: boolean;
};

export const savedFiltersControl = (
  h: H,
  model: Model,
  { filters, canSave, results }: PickerInputs,
) => {
  const panel = model.writes.panel;
  return savedFilterBrowser(h, {
    ...model.browser,
    results,
    selected: appliedFilter(
      model,
      filters,
      Option.getOrUndefined(AsyncResult.value(results))?.items ?? [],
    ),
    customFilters: !sameFilters(filters, {}),
    canSave,
    mutationBusy: panel._tag === "Pinning" || panel._tag === "Preparing",
    mutationError: panel._tag === "Browse" ? (panel.error ?? "") : "",
  });
};
