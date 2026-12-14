import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import * as Layout from "@effective-analytics/workbench-ui/frame-layout";
import * as Theme from "@effective-analytics/workbench-ui/frame-theme";
import { Message as Saved } from "../features/saved-filters/messages";
import { AppRoute } from "./route";

export const Message = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute, navigationSequence: Schema.Int },
  OpenedGenie: {},
  SavedFilterAction: { action: Saved },
  ChangedLayout: { message: Layout.Message },
  ChangedTheme: { message: Theme.Message },
});
export type Message = typeof Message.Type;
