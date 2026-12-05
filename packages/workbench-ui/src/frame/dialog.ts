import { Dialog } from "effect/ui/kit";
import type { View } from "effect/ui";
import type { Child, H } from "../primitives.js";
import { button } from "./button.js";
import { icon } from "./icons.js";

export function dialogHeader<M>(
  h: H<M>,
  options: {
    readonly title: Child<M>;
    readonly description?: string | undefined;
    readonly onClose: M;
    readonly disabled?: boolean;
  },
) {
  return h.div.class("wb-dialog-header").children(
    options.title,
    button(h, {
      label: icon(h, "x"),
      variant: "ghost",
      size: "icon",
      disabled: !!options.disabled,
      onClick: options.onClose,
    }).attrs({ "aria-label": "Close", title: "Close" }),
    ...(options.description ? [h.p.children(options.description)] : []),
  );
}

export function dialog<Message, C extends View.Children<Message>>(
  h: H<Message>,
  options: {
    readonly id: string;
    readonly onClose: Message;
    readonly className: string;
    readonly initialFocus?: boolean;
    readonly triggerId?: string | undefined;
    readonly children: (title: ReturnType<H<Message>["h2"]["attr"]>) => C;
  },
) {
  return Dialog(h, {
    key: options.id,
    props: {
      id: options.id,
      open: true,
      triggerId: options.triggerId,
      initialFocus: options.initialFocus,
    },
    onEmit: {
      RequestedClose: () => options.onClose,
      RequestedOpen: () => undefined,
      Settled: () => undefined,
    },
    view: (parts) => {
      const panel = parts.popup(h.div.class(options.className));
      const portal = parts.portal(h.div.class("wb-modal-host"));
      return h.div
        .class("wb-contents")
        .children(
          portal?.children(
            parts.backdrop(h.div.class("wb-modal-backdrop")),
            parts
              .viewport(h.div.class("wb-modal-viewport"))
              .children(panel.children(options.children(parts.title(h.h2)))),
          ),
        );
    },
  });
}
