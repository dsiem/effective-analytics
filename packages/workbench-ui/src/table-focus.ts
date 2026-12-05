import { Effect, Queue, Stream } from "effect";
import { Mount } from "effect/ui";

// A header shortcut can change the field while the panel is scrolled away.
export const revealField = Mount.makeStream(
  "RevealTableField",
  {},
  (body: HTMLElement) =>
    Stream.callback<never>(() =>
      Effect.sync(() => {
        const panel = body.closest(".wb-table-inspector");
        if (panel?.querySelector(".wb-inspector-tabs :focus")) return;
        const field = body.querySelector<HTMLElement>('[role="combobox"]');
        field?.focus({ preventScroll: true });
        field?.scrollIntoView({ block: "nearest" });
      }),
    ),
);

// Consume Escape before an enclosing dialog (such as Genie) can close too.
const FocusTools = Mount.makeStream(
  "FocusTableTools",
  {},
  (element: HTMLElement) =>
    Stream.callback<void>((queue) =>
      Effect.gen(function* () {
        const doc = element.ownerDocument;
        const table = element.closest(".wb-card,.wb-local-table");
        const quick = element.matches(".wb-quick-editor");
        if (quick) {
          (
            element.querySelector<HTMLInputElement>("input:not([disabled])") ??
            element.querySelector<HTMLElement>('[role="combobox"]')
          )?.focus({ preventScroll: true });
        } else if (!element.querySelector(".wb-facet-body")) {
          const tab = element.querySelector<HTMLElement>(
            '[aria-pressed="true"]',
          );
          tab?.focus({ preventScroll: true });
          tab?.scrollIntoView({ block: "nearest" });
        }
        const escape = (event: KeyboardEvent) => {
          if (
            event.key !== "Escape" ||
            !(event.target instanceof Element) ||
            event.target.closest("[popover]") ||
            element.querySelector('[aria-haspopup][aria-expanded="true"]') ||
            !element.contains(event.target)
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          Queue.offerUnsafe(queue, undefined);
        };
        doc.defaultView?.addEventListener("keydown", escape, true);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            doc.defaultView?.removeEventListener("keydown", escape, true);
            // The inline trigger replaces the editor in the same render.
            queueMicrotask(() => {
              if (
                !doc.activeElement ||
                doc.activeElement === doc.body ||
                element.contains(doc.activeElement)
              )
                table
                  ?.querySelector<HTMLElement>(
                    quick ? ".wb-quick-heading button" : ".wb-explore-trigger",
                  )
                  ?.focus({ preventScroll: true });
            });
          }),
        );
      }),
    ),
);
export const focusTools = <M>(close: M) =>
  FocusTools().pipe(Mount.map(() => close));
