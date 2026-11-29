import { Schema } from "effect";
import { UiSchema } from "@effect/ui";
import * as Layout from "@dsiem/workbench-ui/frame-layout";
import * as Theme from "@dsiem/workbench-ui/frame-theme";
import { AppRoute } from "./route";

export const Message = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute, navigationSequence: Schema.Int },
  OpenedGenie: {},
  ChangedLayout: { message: Layout.Message },
  ChangedTheme: { message: Theme.Message },
});
export type Message = typeof Message.Type;
