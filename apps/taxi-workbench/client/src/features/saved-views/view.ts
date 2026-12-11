import {
  type Filters,
  sameFilters,
} from "@effective-analytics/taxi-contracts/filters";
import { savedViewBrowser } from "./browser-view";
import type { Model } from "./model";
import { appliedView } from "./selection";
import type { Html } from "effect/ui/html";
type H = Html.H<import("../filters/toolbar-message").ToolbarMessage>;

import { AsyncResult } from "effect/reactivity";
import { Option } from "effect";
import type { SavedViewResults } from "./workflow";
type ViewInputs = {
  readonly results: SavedViewResults;
  readonly filters: Filters;
  readonly canSave: boolean;
};

export const savedViewsView = (
  h: H,
  model: Model,
  { filters, canSave, results }: ViewInputs,
) => {
  const panel = model.writes.panel;
  return savedViewBrowser(h, {
    ...model.browser,
    results,
    selected: appliedView(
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
