import { AsyncResult } from "effect/reactivity";
import { Option } from "effect";
import {
  type Filters,
  sameFilters,
} from "@effective-analytics/taxi-contracts/filters";
import type { SavedFilter } from "@effective-analytics/taxi-contracts/saved-filters";
import type { Model } from "./model";

export function appliedFilter(
  model: Pick<Model, "selection" | "browser">,
  filters: Filters,
  matches: readonly SavedFilter[],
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
    ].find((savedFilter) => sameFilters(savedFilter.filters, filters)) ?? null
  );
}
