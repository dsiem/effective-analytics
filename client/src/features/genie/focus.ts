import { Effect, Queue, Schema, Stream } from "effect";
import { Component, Mount } from "effect/ui";
import { Html } from "effect/ui/html";

export const composerRef = Html.ref("genie-composer", "textarea");

export const PanelReturnFocus = Mount.makeStream(
  "PanelReturnFocus",
  {},
  (element: HTMLElement) =>
    Stream.callback<void>((queue) =>
      Effect.gen(function* () {
        const document = element.ownerDocument;
        const opener = document.activeElement;
        element.querySelector("textarea")?.focus({ preventScroll: true });
        // Nested dialogs handle Escape on the document before it reaches the window.
        const escape = (event: KeyboardEvent) => {
          if (
            event.key !== "Escape" ||
            event.defaultPrevented ||
            event.isComposing ||
            !(event.target instanceof Node) ||
            !element.contains(event.target)
          )
            return;
          event.preventDefault();
          Queue.offerUnsafe(queue, undefined);
        };
        document.defaultView?.addEventListener("keydown", escape);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            document.defaultView?.removeEventListener("keydown", escape);
            const active = document.activeElement;
            if (active && active !== document.body && !element.contains(active))
              return;
            if (
              opener instanceof HTMLElement &&
              opener !== document.body &&
              opener.isConnected
            )
              opener.focus({ preventScroll: true });
            else
              document
                .querySelector<HTMLElement>("#genie-trigger")
                ?.focus({ preventScroll: true });
          }),
        );
      }),
    ),
);

// Keep the reading position outside the table. Expanding an answer hides
// the other turns and temporarily shortens the conversation's scroll range.
export const resultFocus = Mount.make(
  "GenieResultFocus",
  { args: { open: Schema.Boolean } },
  (thread: HTMLElement, initial, changes) =>
    Effect.gen(function* () {
      let expanded = initial.open;
      let position = thread.scrollTop;
      let trigger: HTMLElement | null = null;
      const remember = () => {
        if (!expanded) position = thread.scrollTop;
      };
      thread.addEventListener("scroll", remember);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => thread.removeEventListener("scroll", remember)),
      );
      yield* Stream.runForEach(changes, ({ open }) =>
        Effect.sync(() => {
          if (expanded === open) return;
          expanded = open;
          if (open)
            trigger = thread.querySelector(
              ".genie-result-open .genie-result-heading button",
            );
          thread.scrollTop = open ? 0 : position;
          const active = thread.ownerDocument.activeElement;
          if (
            active &&
            active !== thread.ownerDocument.body &&
            !thread.closest(".genie-panel")?.contains(active)
          )
            return;
          trigger?.focus({ preventScroll: true });
          if (!open) trigger?.scrollIntoView({ block: "nearest" });
        }),
      );
      return Component.noop;
    }).pipe(Effect.scoped),
);
