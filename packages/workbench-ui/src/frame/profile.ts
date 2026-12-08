import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Popover } from "effect/ui/kit";
import { Schema } from "effect";

const Message = UiSchema.TaggedEnum({ Opened: {}, Closed: {} });

export const Profile = Html.component({
  name: "Profile",
  restore: false,
  props: Schema.Struct({
    name: Schema.String,
    label: Schema.String,
    detail: Schema.optional(Schema.String),
    subtitle: Schema.optional(Schema.NullOr(Schema.String)),
    collapsed: Schema.Boolean,
  }),
  model: Schema.Boolean,
  message: Message,
}).make({
  init: () => false,
  update: { Opened: () => true, Closed: () => false },
  view: (h, open) => {
    const { name, label, subtitle, detail, collapsed } = h.props;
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
        h.div.children(
          popover
            .trigger({
              element: h.button.class("wb-profile").attr("aria-label", label),
              openOnHover: true,
            })
            .children(
              h.span.class("wb-avatar").children(initials),
              h.span
                .class("wb-sidebar-label")
                .children(
                  h.span.class("wb-profile-name").children(name),
                  subtitle && h.span.class("wb-caption").children(subtitle),
                ),
            ),
          popover
            .portal(h.div)
            ?.children(
              popover
                .positioner(h.div)
                .children(
                  popover
                    .popup(h.div.class("wb-action-menu wb-profile-details"))
                    .children(
                      popover
                        .title(h.h2.class("wb-profile-name"))
                        .children(name),
                      subtitle &&
                        popover
                          .description(h.p.class("wb-caption"))
                          .children(subtitle),
                      detail && h.p.class("wb-caption").children(detail),
                    ),
                ),
            ),
        ),
    });
  },
});
