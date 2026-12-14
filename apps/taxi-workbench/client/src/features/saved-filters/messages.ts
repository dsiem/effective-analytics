import { Notice } from "../../lib/request-state";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { SavedFilter } from "@effective-analytics/taxi-contracts/saved-filters";
import { RecentIds, Shortcuts } from "./browser-model";
import { writes } from "./workflow";

const browserMessages = {
  SetPickerOpen: { open: Schema.Boolean },
  MovedSavedFilterPickerFocus: { id: Schema.String },
  SavedFilterSearchChanged: { value: Schema.String },
  BrowseSavedFilters: {},
  ShowSavedFilterShortcuts: {},
  LoadSavedFilterShortcuts: {},
  LoadedSavedFilterShortcuts: {
    version: Schema.Number,
    result: Schema.Result(Shortcuts, Notice),
    recentIds: RecentIds,
  },
};

export const BrowserMessage = UiSchema.TaggedEnum(browserMessages);
export type BrowserMessage = typeof BrowserMessage.Type;

export const Message = UiSchema.TaggedEnum({
  ...browserMessages,
  CloseSavedFilterDialog: {},
  GotSavedFilterWriteMessage: { message: writes.Message },
  ClearSavedFilter: {},
  NewSavedFilter: {},
  ApplySavedFilter: { savedFilter: SavedFilter },
});
export type Message = typeof Message.Type;

export const savedFilterWrite = (message: typeof writes.Message.Type) =>
  Message.GotSavedFilterWriteMessage({ message });
