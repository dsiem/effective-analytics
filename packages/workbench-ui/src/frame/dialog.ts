import { Dialog } from "effect/ui/kit";
import type { View } from "effect/ui";
import type { H } from "../primitives.js";

export function dialog<Message, C extends View.Children<Message>>(
  h: H<Message>,
  options: {
    readonly id: string;
    readonly onClose: Message;
    readonly className: string;
    readonly initialFocus?: boolean;
    readonly children: (title: ReturnType<H<Message>["h2"]["attr"]>) => C;
  },
) {
  return Dialog(h, {
    key: options.id,
    props: { id: options.id, open: true, initialFocus: options.initialFocus },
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
