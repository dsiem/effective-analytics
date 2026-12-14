import { Component, Mount } from "effect/ui";
import { Effect, Schema, Stream } from "effect";

const Reading = Schema.Struct({
  x: Schema.Finite,
  label: Schema.String,
  value: Schema.String,
});
export const readingText = ({ label, value }: typeof Reading.Type) =>
  `${label}: ${value}`;

export const ChartHover = Mount.make(
  "ChartHover",
  { args: { readings: Schema.Array(Reading) } },
  (frame: HTMLDivElement, initial, changes) =>
    Effect.gen(function* () {
      const plot = frame.querySelector<SVGRectElement>(".wb-chart-hit-area");
      const guide = frame.querySelector<SVGLineElement>(".wb-chart-guide");
      const focusMarker = frame.querySelector(".wb-chart-focus-marker");
      const control = frame.querySelector("input");
      const tooltip = frame.querySelector<HTMLDivElement>(".wb-chart-tooltip");
      if (!plot || !guide || !focusMarker || !control || !tooltip)
        return Component.noop;

      // The hit rectangle and optional HTML controls share the plot geometry.
      const surface = frame.querySelector<SVGGElement>(".wb-chart-interaction");
      if (!surface) return Component.noop;
      let readings = initial.readings;
      let pointerIndex: number | undefined;
      let activeIndex: number | undefined;
      const controlIsFocused = () =>
        frame.ownerDocument.activeElement === control;
      const options = { signal: yield* Effect.abortSignal };

      const show = (index: number | undefined) => {
        activeIndex = index;
        const reading = index === undefined ? undefined : readings[index];
        tooltip.hidden = !reading;
        guide.setAttribute("visibility", reading ? "visible" : "hidden");
        if (!reading) return;

        guide.setAttribute("x1", String(reading.x));
        guide.setAttribute("x2", String(reading.x));
        tooltip.toggleAttribute(
          "data-align-left",
          reading.x >= plot.x.baseVal.value + plot.width.baseVal.value / 2,
        );
        tooltip.textContent = readingText(reading);
      };

      const updateControl = () => {
        const reading = readings[control.valueAsNumber];
        if (!reading) return;
        control.setAttribute("aria-valuetext", readingText(reading));
        focusMarker.setAttribute("cx", String(reading.x));
      };

      const inspectWithKeyboard = () => {
        updateControl();
        show(control.valueAsNumber);
      };
      const leaveChart = () => {
        pointerIndex = undefined;
        if (!controlIsFocused()) show(undefined);
      };

      const inspectPoint = (event: PointerEvent) => {
        const bounds = plot.getBoundingClientRect();
        if (!readings.length || bounds.width <= 0) return;
        const x =
          plot.x.baseVal.value +
          ((event.clientX - bounds.left) / bounds.width) *
            plot.width.baseVal.value;
        // The closest observation can be far from its ordinal position on a time axis.
        let left = 0;
        let right = readings.length - 1;
        while (left < right) {
          const middle = Math.floor((left + right) / 2);
          const midpoint = (readings[middle]!.x + readings[middle + 1]!.x) / 2;
          if (x < midpoint) right = middle;
          else left = middle + 1;
        }
        pointerIndex = left;
        if (controlIsFocused() || event.pointerType === "touch") {
          control.valueAsNumber = left;
          updateControl();
        }
        if (left !== activeIndex) show(left);
      };
      let touchStart: { id: number; x: number; y: number } | undefined;
      surface.addEventListener(
        "pointerdown",
        (event) => {
          if (event.pointerType === "touch")
            touchStart = event.isPrimary
              ? { id: event.pointerId, x: event.clientX, y: event.clientY }
              : undefined;
        },
        options,
      );
      surface.addEventListener(
        "pointermove",
        (event) => {
          if (event.pointerType !== "touch") inspectPoint(event);
          else if (
            touchStart &&
            Math.hypot(
              event.clientX - touchStart.x,
              event.clientY - touchStart.y,
            ) > 10
          )
            touchStart = undefined;
        },
        options,
      );
      surface.addEventListener(
        "pointerup",
        (event) => {
          if (
            event.pointerType === "touch" &&
            event.pointerId === touchStart?.id
          )
            inspectPoint(event);
          touchStart = undefined;
        },
        options,
      );
      frame.addEventListener(
        "pointerleave",
        (event) => {
          // Browsers send pointerleave immediately after a finger lifts.
          if (event.pointerType !== "touch") leaveChart();
        },
        options,
      );
      frame.addEventListener(
        "pointercancel",
        () => {
          touchStart = undefined;
          leaveChart();
        },
        options,
      );
      frame.ownerDocument.addEventListener(
        "pointerdown",
        (event) => {
          if (
            event.pointerType === "touch" &&
            !event.composedPath().includes(frame)
          ) {
            pointerIndex = undefined;
            show(undefined);
          }
        },
        options,
      );
      control.addEventListener("focus", inspectWithKeyboard, options);
      control.addEventListener("input", inspectWithKeyboard, options);
      control.addEventListener("blur", () => show(pointerIndex), options);
      frame.ownerDocument.addEventListener(
        "keydown",
        (event) => {
          if (event.key !== "Escape" || activeIndex === undefined) return;
          pointerIndex = undefined;
          show(undefined);
        },
        options,
      );

      yield* Stream.runForEach(changes, ({ readings: next }) =>
        Effect.sync(() => {
          readings = next;
          pointerIndex = undefined;
          updateControl();
          show(
            controlIsFocused() && activeIndex !== undefined
              ? control.valueAsNumber
              : undefined,
          );
        }),
      );
      return Component.noop;
    }).pipe(Effect.scoped),
);
