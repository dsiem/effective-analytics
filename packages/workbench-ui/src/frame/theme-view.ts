import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Menu } from "@effect/ui-kit";
import { Schema } from "effect";
import { icon } from "./icons.js";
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
    collapsed: Schema.Boolean,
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
    const { preference, collapsed } = h.props;
    return Menu(h, {
      props: {
        open,
        items: Theme.ThemePreference.literals.map((value) => ({
          value,
          label: value,
          checked: value === preference,
        })),
        side: collapsed ? "right" : "top",
        align: collapsed ? "end" : "start",
        sideOffset: collapsed ? 20 : 8,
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
        h.div.class("appearance-selector").children(
          menu
            .trigger({
              element: h.button
                .class("btn btn-ghost appearance-trigger")
                // Menu focuses its popup on press. WebKit would then focus the sidebar dialog.
                .on("mousedown", () => undefined, { preventDefault: "always" })
                .attr("aria-label", `Theme: ${preference}`)
                .attr("title", `Appearance: ${preference}`),
            })
            .children(
              h.span
                .class("appearance-content")
                .children(
                  icon(h, icons[preference]),
                  h.span.class("sidebar-label").children("Appearance"),
                  h.span
                    .class("appearance-value sidebar-label")
                    .children(preference),
                  h.span
                    .class("appearance-chevron sidebar-label")
                    .children(icon(h, "chevron-down")),
                ),
            ),
          menu.positioner(h.div).children(
            menu.popup(h.div.class("action-menu")).children(
              menu.radioGroup(h.div).children(
                Theme.ThemePreference.literals.map((value) =>
                  menu
                    .radioItem({
                      closeOnClick: true,
                      element: h.div.class("action-menu-option"),
                      value,
                    })
                    .children(
                      h.div
                        .class("flex items-center gap-3 w-full")
                        .children(
                          icon(h, icons[value]),
                          h.span.class("flex-1").children(value),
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
  collapsed: boolean,
  onMessage: (message: Theme.Message) => M,
) =>
  Appearance(h, {
    props: { preference: theme.preference, collapsed },
    onEmit: ({ preference }) =>
      onMessage(Theme.Message.SelectedPreference({ preference })),
  });
