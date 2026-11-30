import { Mount } from "@effect/ui";
import { Effect, Stream } from "effect";

export const TrackTripColumns = Mount.makeStream(
  "TrackTripColumns",
  {},
  (element: HTMLDivElement) =>
    Stream.callback<never>(() =>
      Effect.gen(function* () {
        const measure = () => {
          const overflow = element.scrollWidth - element.clientWidth;
          element.toggleAttribute("data-has-overflow-x", overflow > 0);
          element.toggleAttribute(
            "data-overflow-x-end",
            overflow - Math.abs(element.scrollLeft) > 1,
          );
        };

        const resize = new ResizeObserver(measure);
        resize.observe(element);
        const table = element.querySelector("table");
        if (table) resize.observe(table);
        element.addEventListener("scroll", measure, { passive: true });
        measure();

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            resize.disconnect();
            element.removeEventListener("scroll", measure);
          }),
        );
      }),
    ),
);
