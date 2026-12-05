import { Html } from "effect/ui/html";
export const composerRef = Html.ref("genie-composer", "textarea");
import { Mount } from "effect/ui";
import { Effect, Queue, Stream } from "effect";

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
            if (opener instanceof HTMLElement && opener.isConnected)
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
