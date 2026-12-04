import { Effect, Schema, Stream } from "effect";
import { Mount } from "effect/ui";

export const TicketMount = Mount.makeStream(
  "TicketTriage",
  { args: { demo: Schema.Boolean } },
  (host: HTMLElement, { demo }) =>
    Stream.callback<never>((_queue) =>
      Effect.acquireRelease(
        Effect.promise(async () => (await import("./app")).mount(demo, host)),
        (dispose) => Effect.sync(dispose),
      ).pipe(Effect.asVoid),
    ),
);
