import { Schema, Struct } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Menu } from "effect/ui/kit";
import { icon } from "@effective-analytics/ui-controls";
import { menuId, rowDialogId } from "./picker";

const icons = {
  Edit: "pencil",
  CopyFilter: "copy",
  Delete: "trash-2",
} as const;
const Action = Schema.Literals(Struct.keys(icons));
const isAction = Schema.is(Action);
const ownerItems = Action.literals.map((value) => ({
  value,
  label: value === "CopyFilter" ? "Save a copy" : value,
}));
const readerItems = ownerItems.filter(({ value }) => value === "CopyFilter");
const Message = UiSchema.TaggedEnum({
  Opened: {},
  Closed: {},
  Settled: {},
  Picked: { action: Action },
});

export const SavedFilterRowMenu = Html.component({
  name: "SavedFilterRowMenu",
  restore: false,
  props: Schema.Struct({
    savedFilterId: Schema.String,
    title: Schema.String,
    disabled: Schema.Boolean,
    isOwner: Schema.Boolean,
  }),
  model: Schema.Struct({
    open: Schema.Boolean,
    pending: Schema.NullOr(Action),
  }),
  message: Message,
  events: Message.cases.Picked,
}).make({
  init: () => ({ open: false, pending: null }),
  update: {
    Opened: ($) => ($.model.pending ? $.model : $.evolve({ open: true })),
    Closed: ($) => $.evolve({ open: false }),
    Picked: ($, { action }) => $.evolve({ open: false, pending: action }),
    Settled: ($) =>
      $.model.pending
        ? $.evolve({ pending: null }).emit(
            Message.Picked({ action: $.model.pending }),
          )
        : $.model,
  },
  view: (h, { open }) => {
    const items = h.props.isOwner ? ownerItems : readerItems;
    return Menu(h, {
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
          isAction(value) ? Message.Picked({ action: value }) : undefined,
        Highlighted: () => undefined,
        RequestedQuery: () => undefined,
        Settled: ({ open }) => (open ? undefined : Message.Settled()),
      },
      view: (menu) =>
        h.div.children(
          menu
            .trigger({
              element: h.button
                .id(menuId(h.props.savedFilterId))
                .attr("data-final-focus", rowDialogId(h.props.savedFilterId))
                .class("wb-btn wb-btn-ghost wb-btn-icon")
                .on("mousedown", () => undefined, { preventDefault: "always" })
                .attr("aria-label", `More actions for ${h.props.title}`),
            })
            .children(icon(h, "ellipsis")),
          menu.positioner(h.div).children(
            menu.popup(h.div.class("wb-action-menu")).children(
              items.map(({ value, label }) =>
                menu
                  .item({
                    element: h.div.class("wb-action-menu-option"),
                    value,
                    closeOnClick: true,
                  })
                  .children(
                    h.div
                      .class("flex items-center gap-3")
                      .children(icon(h, icons[value]), h.span.children(label)),
                  ),
              ),
            ),
          ),
        ),
    });
  },
});
