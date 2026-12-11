import { AsyncResult } from "effect/reactivity";
import { Option } from "effect";
import {
  type Filters,
  sameFilters,
} from "@effective-analytics/taxi-contracts/filters";
import type { SavedView } from "@effective-analytics/taxi-contracts/saved-views";
import type { Model } from "./model";

export function appliedView(
  model: Pick<Model, "selection" | "browser">,
  filters: Filters,
  matches: readonly SavedView[],
) {
  const selection = Option.getOrUndefined(model.selection);
  if (selection && sameFilters(selection.filters, filters)) return selection;
  const shortcuts = Option.getOrUndefined(
    AsyncResult.value(model.browser.shortcuts),
  );
  return (
    [
      ...matches,
      ...(shortcuts?.rows ?? []),
      ...(shortcuts?.recents ?? []),
    ].find((savedView) => sameFilters(savedView.filters, filters)) ?? null
  );
}
