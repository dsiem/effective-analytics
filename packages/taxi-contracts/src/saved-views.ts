import { Filters } from "./filters.js";
import { savedViewSchemas } from "@dsiem/workbench-core/contracts";
export {
  SavedViewCursor,
  SavedViewPin,
  SavedViewSearch,
} from "@dsiem/workbench-core/contracts";

export const { SavedViewInput, SavedView, SavedViewsPage } =
  savedViewSchemas(Filters);
export type SavedViewInput = typeof SavedViewInput.Type;
export type SavedView = typeof SavedView.Type;
export type SavedViewsPage = typeof SavedViewsPage.Type;
