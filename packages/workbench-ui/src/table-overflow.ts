import { Mount } from "effect/ui";
import { Effect, Stream } from "effect";

export const TrackTableOverflow = Mount.makeStream(
  "TrackTableOverflow",
  {},
  (element: HTMLDivElement) =>
    Stream.callback<never>(() =>
      Effect.gen(function* () {
        const measure = () => {
          const overflow = element.scrollWidth - element.clientWidth;
          const position =
            overflow <= 0
              ? "none"
              : overflow - Math.abs(element.scrollLeft) > 1
                ? "more"
                : "end";
          element.dataset.overflowX = position;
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
