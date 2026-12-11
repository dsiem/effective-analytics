import { Notice } from "../../lib/request-state";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { SavedView } from "@effective-analytics/taxi-contracts/saved-views";
import { RecentIds, Shortcuts } from "./browser-model";
import { writes } from "./workflow";

const browserMessages = {
  SetPickerOpen: { open: Schema.Boolean },
  MovedSavedViewPickerFocus: { id: Schema.String },
  CompletedPersistRecentSavedViews: {},
  CompletedRememberRecentSavedView: {},
  CompletedFocusSavedViewSearch: {},
  SavedViewSearchChanged: { value: Schema.String },
  BrowseSavedViews: {},
  ShowSavedViewShortcuts: {},
  LoadSavedViewShortcuts: {},
  LoadedSavedViewShortcuts: {
    version: Schema.Number,
    result: Schema.Result(Shortcuts, Notice),
    recentIds: RecentIds,
  },
};

export const BrowserMessage = UiSchema.TaggedEnum(browserMessages);
export type BrowserMessage = typeof BrowserMessage.Type;

export const Message = UiSchema.TaggedEnum({
  ...browserMessages,
  CloseSavedViewDialog: {},
  GotFindingWriteMessage: { message: writes.Message },
  ClearView: {},
  NewSavedView: {},
  RestoreView: { savedView: SavedView },
});
export type Message = typeof Message.Type;

export const savedViewWrite = (message: typeof writes.Message.Type) =>
  Message.GotFindingWriteMessage({ message });
