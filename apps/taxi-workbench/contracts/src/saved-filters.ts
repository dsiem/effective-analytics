import { Filters } from "./filters.js";
import { savedFilterSchemas } from "@effective-analytics/workbench-core/contracts";
export {
  SavedFilterCursor,
  SavedFilterPin,
  SavedFilterSearch,
} from "@effective-analytics/workbench-core/contracts";

export const { SavedFilterInput, SavedFilter, SavedFiltersPage } =
  savedFilterSchemas(Filters);
export type SavedFilterInput = typeof SavedFilterInput.Type;
export type SavedFilter = typeof SavedFilter.Type;
export type SavedFiltersPage = typeof SavedFiltersPage.Type;
