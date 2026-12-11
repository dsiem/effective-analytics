import { Command, type Component, UiSchema } from "effect/ui";
import { Schema } from "effect";
import type { Transition } from "../transition.js";

export const Model = Schema.Struct({
  sidebar: Schema.Boolean,
  mobile: Schema.Boolean,
  mobileNavigation: Schema.Boolean,
  tooltip: Schema.NullOr(Schema.String),
});
export type Model = typeof Model.Type;
export const Message = UiSchema.TaggedEnum({
  Resized: { mobile: Schema.Boolean },
  ToggleSidebar: {},
  CloseNavigation: {},
  OpenedTooltip: { id: Schema.String },
  ClosedTooltip: { id: Schema.String },
});
export type Message = typeof Message.Type;
export const init = (): Model => ({
  sidebar: true,
  mobile: false,
  mobileNavigation: false,
  tooltip: null,
});
export class PersistSidebar extends Command.Service<PersistSidebar>()(
  "@effective-analytics/workbench-ui/WorkspaceFrame/PersistSidebar",
  {
    args: { open: Schema.Boolean },
  },
) {}
export const restore = (
  model: Model,
  { sidebar, mobile }: Pick<Model, "sidebar" | "mobile">,
): Model => ({ ...model, sidebar, mobile });
export const closeNavigation = (model: Model): Model =>
  model.mobileNavigation || model.tooltip
    ? { ...model, mobileNavigation: false, tooltip: null }
    : model;
export function update(
  model: Model,
  message: Message,
): Transition<Model, Component.Noop, PersistSidebar> {
  switch (message._tag) {
    case "Resized":
      return { model: closeNavigation({ ...model, mobile: message.mobile }) };
    case "ToggleSidebar":
      return model.mobile
        ? { model: { ...model, mobileNavigation: !model.mobileNavigation } }
        : {
            model: { ...model, sidebar: !model.sidebar, tooltip: null },
            commands: [PersistSidebar.make({ open: !model.sidebar })],
          };
    case "CloseNavigation":
      return { model: closeNavigation(model) };
    case "OpenedTooltip":
      return { model: { ...model, tooltip: message.id } };
    case "ClosedTooltip":
      return {
        model:
          model.tooltip === message.id ? { ...model, tooltip: null } : model,
      };
  }
}
