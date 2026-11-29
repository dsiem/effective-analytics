import { Html } from "@effect/ui/html";
export const composerRef = Html.ref("genie-composer", "textarea");
import { Mount } from "@effect/ui";
import { Effect, Stream } from "effect";

export const PanelReturnFocus = Mount.makeStream(
  "PanelReturnFocus",
  {},
  (element: HTMLElement) =>
    Stream.callback<never>(() =>
      Effect.gen(function* () {
        const document = element.ownerDocument;
        const opener = document.activeElement;
        element.querySelector("textarea")?.focus();
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            if (opener instanceof HTMLElement && opener.isConnected)
              opener.focus();
            else document.querySelector<HTMLElement>("#genie-trigger")?.focus();
          }),
        );
      }),
    ),
);
