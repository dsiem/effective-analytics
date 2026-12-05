import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Menu } from "effect/ui/kit";
import { icon } from "../../ui/icons";

const items = [
  { value: "Edit", label: "Edit", icon: "pencil" },
  { value: "Delete", label: "Delete", icon: "trash-2" },
] as const;
const Action = Schema.Literals(["Edit", "Delete"]);
const Message = UiSchema.TaggedEnum({
  Opened: {},
  Closed: {},
  Picked: { action: Action },
});

export const SavedViewRowMenu = Html.component({
  name: "SavedViewRowMenu",
  restore: false,
  props: Schema.Struct({ title: Schema.String, disabled: Schema.Boolean }),
  model: Schema.Boolean,
  message: Message,
  events: Message.cases.Picked,
}).make({
  init: () => false,
  update: {
    Opened: () => true,
    Closed: () => false,
    Picked: ($, event) => $.set(false).emit(event),
  },
  view: (h, open) =>
    Menu(h, {
      props: {
        open,
        items,
        disabled: h.props.disabled,
        modal: false,
        align: "end",
        sideOffset: 4,
        positionMethod: "fixed",
      },
      onEmit: {
        RequestedOpen: () => Message.Opened(),
        RequestedClose: () => Message.Closed(),
        Picked: ({ value }) =>
          Schema.is(Action)(value)
            ? Message.Picked({ action: value })
            : undefined,
        Highlighted: () => undefined,
        RequestedQuery: () => undefined,
        Settled: () => undefined,
      },
      view: (menu) =>
        h.div.children(
          menu
            .trigger({
              element: h.button
                .class("wb-btn wb-btn-ghost wb-btn-icon")
                .on("mousedown", () => undefined, { preventDefault: "always" })
                .attr("aria-label", `More actions for ${h.props.title}`),
            })
            .children(icon(h, "ellipsis")),
          menu.positioner(h.div).children(
            menu.popup(h.div.class("wb-action-menu")).children(
              items.map(({ value, label, icon: name }) =>
                menu
                  .item({
                    element: h.div.class("wb-action-menu-option"),
                    value,
                    closeOnClick: true,
                  })
                  .children(
                    h.div
                      .class("flex items-center gap-3")
                      .children(icon(h, name), h.span.children(label)),
                  ),
              ),
            ),
          ),
        ),
    }),
});
