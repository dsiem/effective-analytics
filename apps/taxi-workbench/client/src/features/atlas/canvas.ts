import { Effect, Queue, Stream } from "effect";
import { Component, Mount } from "effect/ui";
import { atlasIndex } from "./data";
import { AtlasSnapshot } from "./load";
import { readPalette } from "./palette";
import { tideBounds } from "./projection";
import { RenderInput, sceneFor } from "./scene";

const transitionMillis = 650;

export const AtlasCanvas = Mount.make(
  "AtlasCanvas",
  { args: RenderInput.fields },
  (canvas: HTMLCanvasElement, initial, changes) =>
    Effect.gen(function* () {
      const context = yield* Effect.try(() => {
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Unable to create the atlas canvas.");
        return context;
      });
      const { paint } = yield* Effect.tryPromise(() => import("./paint"));
      const atlas = atlasIndex(yield* AtlasSnapshot.get({}));
      const bounds = tideBounds(atlas.zones);
      const frames = yield* Queue.dropping<number>(1);
      const reduced = yield* Effect.try(() =>
        matchMedia("(prefers-reduced-motion: reduce)"),
      );
      let frame: number | undefined;
      let palette: ReturnType<typeof readPalette> | undefined;
      let input = initial;
      let scene = sceneFor(atlas, input, input.period);
      let elapsed = 0;
      let progress = 1;
      let lastTime: number | undefined;

      function requestFrame() {
        frame ??= requestAnimationFrame((time) => {
          frame = undefined;
          Queue.offerUnsafe(frames, time);
        });
      }
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (frame !== undefined) cancelAnimationFrame(frame);
        }),
      );

      const resize = yield* Effect.acquireRelease(
        Effect.try(() => new ResizeObserver(requestFrame)),
        (observer) => Effect.sync(() => observer.disconnect()),
      );
      yield* Effect.try(() => resize.observe(canvas));
      const theme = yield* Effect.acquireRelease(
        Effect.try(
          () =>
            new MutationObserver(() => {
              palette = undefined;
              requestFrame();
            }),
        ),
        (observer) => Effect.sync(() => observer.disconnect()),
      );
      yield* Effect.try(() =>
        theme.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ["class", "style", "data-analytics-ui"],
        }),
      );
      const signal = yield* Effect.abortSignal;
      yield* Effect.try(() =>
        reduced.addEventListener("change", requestFrame, { signal }),
      );

      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          const sameSelection =
            input.mode === next.mode &&
            input.originId === next.originId &&
            input.destinationId === next.destinationId;
          if (!sameSelection || input.period !== next.period) {
            const animate =
              sameSelection &&
              input.playing &&
              next.playing &&
              !reduced.matches;
            scene = sceneFor(atlas, next, animate ? input.period : next.period);
            progress = animate ? 0 : 1;
            lastTime = undefined;
          }
          if (input.playing !== next.playing) lastTime = undefined;
          input = next;
          requestFrame();
        }),
      ).pipe(Effect.forkScoped);

      requestFrame();
      yield* Stream.runForEach(Stream.fromQueue(frames), (time) =>
        Effect.try(() => {
          const moving = input.playing && !reduced.matches;
          if (reduced.matches) progress = 1;
          if (moving && lastTime !== undefined) {
            const delta = Math.max(0, time - lastTime);
            elapsed += delta;
            progress = Math.min(1, progress + delta / transitionMillis);
          }
          palette ??= readPalette(canvas.parentElement ?? canvas);
          paint(
            context,
            palette,
            atlas.zones,
            bounds,
            scene,
            progress * progress * (3 - 2 * progress),
            elapsed,
          );
          if (moving && (progress < 1 || input.mode === "Rivers of light")) {
            lastTime = time;
            requestFrame();
          } else {
            lastTime = undefined;
          }
        }),
      );
      return Component.noop;
    }).pipe(
      Effect.scoped,
      Effect.catch(() => Effect.succeed("canvas-unavailable" as const)),
    ),
);
