import { Effect, Schema, Stream } from "effect";
import { Component, Mount } from "effect/ui";
import { Html } from "effect/ui/html";

export const composerRef = Html.ref("genie-composer", "textarea");

// Genie can be opened by a chart as well as the header button.
export const returnToOpener = Mount.make(
  "GenieOpener",
  { beforeCommit: true },
  (panel: HTMLElement) =>
    Effect.callback<never>(() => {
      const doc = panel.ownerDocument;
      const opener = doc.activeElement;
      // The mobile dialog must release the page's inert state before focus moves.
      const restore = () => {
        const active = doc.activeElement;
        if (active && active !== doc.body && !panel.contains(active)) return;
        const target =
          opener instanceof HTMLElement &&
          opener !== doc.body &&
          opener.isConnected
            ? opener
            : doc.getElementById("genie-trigger");
        target?.focus({ preventScroll: true });
      };
      return Effect.sync(() => queueMicrotask(restore));
    }),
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
