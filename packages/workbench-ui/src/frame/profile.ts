import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Popover } from "@effect/ui-kit";
import { Schema } from "effect";

const Message = UiSchema.TaggedEnum({ Opened: {}, Closed: {} });

export const Profile = Html.component({
  name: "Profile",
  restore: false,
  props: Schema.Struct({
    name: Schema.String,
    email: Schema.optional(Schema.NullOr(Schema.String)),
    collapsed: Schema.Boolean,
  }),
  model: Schema.Boolean,
  message: Message,
}).make({
  init: () => false,
  update: { Opened: () => true, Closed: () => false },
  view: (h, open) => {
    const { name, email, collapsed } = h.props;
    const initials = name
      .split(/\s+/)
      .map((part) => part[0])
      .slice(0, 2)
      .join("")
      .toUpperCase();
    return Popover(h, {
      props: {
        open,
        side: collapsed ? "right" : "top",
        align: collapsed ? "end" : "start",
        sideOffset: collapsed ? 20 : 8,
      },
      onEmit: {
        RequestedOpen: () => Message.Opened(),
        RequestedClose: () => Message.Closed(),
        Settled: () => undefined,
      },
      view: (popover) =>
        h.div.class("sidebar-profile").children(
          popover
            .trigger({
              element: h.button
                .class("profile")
                .attr("aria-label", "Signed in as " + name),
              openOnHover: true,
            })
            .children(
              h.span.class("avatar").children(initials),
              h.span
                .class("sidebar-label min-w-0")
                .children(
                  h.span
                    .class("block text-sm font-medium truncate")
                    .children(name),
                  email &&
                    h.span
                      .class("block muted text-xs truncate")
                      .children(email),
                ),
            ),
          popover
            .portal(h.dialog)
            ?.children(
              popover
                .positioner(h.div)
                .children(
                  popover
                    .popup(h.div.class("action-menu profile-details"))
                    .children(
                      popover
                        .title(h.h2.class("text-sm font-medium"))
                        .children(name),
                      email &&
                        popover
                          .description(h.p.class("muted text-xs"))
                          .children(email),
                    ),
                ),
            ),
        ),
    });
  },
});
