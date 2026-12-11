import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Menu } from "effect/ui/kit";
import { Schema } from "effect";
import { icon } from "@effective-analytics/ui-controls";
import type { H } from "../primitives.js";
import * as Theme from "./theme.js";

const icons = { Dark: "moon", Light: "sun", System: "monitor" } as const;
const Message = UiSchema.TaggedEnum({
  Opened: {},
  Closed: {},
  Picked: { preference: Theme.ThemePreference },
});
const Appearance = Html.component({
  name: "Appearance",
  restore: false,
  props: Schema.Struct({
    preference: Theme.ThemePreference,
  }),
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
  view: (h, open) => {
    const { preference } = h.props;
    return Menu(h, {
      props: {
        open,
        items: Theme.ThemePreference.literals.map((value) => ({
          value,
          label: value,
          checked: value === preference,
        })),
        side: "bottom",
        align: "end",
        sideOffset: 8,
      },
      onEmit: {
        RequestedOpen: () => Message.Opened(),
        RequestedClose: () => Message.Closed(),
        Picked: ({ value }) =>
          Schema.is(Theme.ThemePreference)(value)
            ? Message.Picked({ preference: value })
            : undefined,
        Highlighted: () => undefined,
        RequestedQuery: () => undefined,
        Settled: () => undefined,
      },
      view: (menu) =>
        h.div.class("wb-appearance-selector").children(
          menu
            .trigger({
              element: h.button
                .class("wb-btn wb-btn-ghost wb-btn-icon wb-appearance-trigger")
                // WebKit's default mousedown focus overrides the menu's focus.
                .on("mousedown", () => undefined, { preventDefault: "always" })
                .attr("aria-label", `Theme: ${preference}`)
                .attr("title", `Appearance: ${preference}`),
            })
            .children(icon(h, icons[preference])),
          menu.positioner(h.div).children(
            menu.popup(h.div.class("wb-action-menu")).children(
              menu.radioGroup(h.div).children(
                Theme.ThemePreference.literals.map((value) =>
                  menu
                    .radioItem({
                      closeOnClick: true,
                      element: h.div.class("wb-action-menu-option"),
                      value,
                    })
                    .children(
                      h.div
                        .class("wb-appearance-option")
                        .children(
                          icon(h, icons[value]),
                          h.span.children(value),
                          menu
                            .radioItemIndicator({ element: h.span, value })
                            ?.children(icon(h, "check")),
                        ),
                    ),
                ),
              ),
            ),
          ),
        ),
    });
  },
});

export const themeSelector = <M>(
  h: H<M>,
  theme: Theme.Model,
  onMessage: (message: Theme.Message) => M,
) =>
  Appearance(h, {
    props: { preference: theme.preference },
    onEmit: ({ preference }) =>
      onMessage(Theme.Message.SelectedPreference({ preference })),
  });
