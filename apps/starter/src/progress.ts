import {
  Clock,
  Context,
  Deferred,
  type Duration,
  Effect,
  Layer,
  Schema,
  Stream,
  SubscriptionRef,
} from "effect";
import { Command } from "effect/ui";

export const Notice = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  message: Schema.String,
  elapsedSeconds: Schema.Int,
  slow: Schema.Boolean,
});
type Read = Omit<typeof Notice.Type, "elapsedSeconds"> & {
  startedAt: bigint;
  cancel: Deferred.Deferred<void>;
};

export function elapsedTime(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

// Each mounted app owns its reads. Only display data crosses into the UI model.
class Reads extends Context.Service<
  Reads,
  SubscriptionRef.SubscriptionRef<readonly Read[]>
>()("Reads") {}
export const notices = Stream.unwrap(
  Effect.map(Reads, SubscriptionRef.changes),
).pipe(
  // One clock for all pending reads. Recompute from the start after a background tab resumes.
  Stream.switchMap((active) => {
    if (!active.length) return Stream.succeed([]);
    return Stream.tick("1 second").pipe(
      Stream.mapEffect(() => Clock.currentTimeNanos),
      Stream.map((now) =>
        active.map(({ id, label, message, slow, startedAt }) => ({
          id,
          label,
          message,
          slow,
          elapsedSeconds: Number((now - startedAt) / 1_000_000_000n),
        })),
      ),
    );
  }),
);

export class CancelRead extends Command.Service<CancelRead>()("CancelRead", {
  args: { id: Schema.String },
  success: Schema.Void,
}) {
  static readonly handler = Effect.map(
    Reads,
    (reads) =>
      ({ id }: { id: string }) =>
        Effect.gen(function* () {
          const active = yield* SubscriptionRef.get(reads);
          const read = active.find((read) => read.id === id);
          if (read) yield* Deferred.succeed(read.cancel, undefined);
        }),
  );
  static readonly layer = this.toLayer(this.handler);
}

export const progressLayer = CancelRead.layer.pipe(
  Layer.provideMerge(
    Layer.effect(Reads, SubscriptionRef.make<readonly Read[]>([])),
  ),
);

export const Cancelled = Schema.TaggedStruct("Cancelled", {});

export const withProgress =
  (
    label: string,
    {
      slowAfter = "30 seconds",
      message = `Loading ${label}…`,
    }: { slowAfter?: Duration.Input; message?: string } = {},
  ) =>
  <A, E, R>(read: Effect.Effect<A, E, R>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const reads = yield* Reads;
        const id = crypto.randomUUID();
        const cancel = yield* Deferred.make<void>();
        const startedAt = yield* Clock.currentTimeNanos;
        yield* Effect.acquireRelease(
          SubscriptionRef.update(reads, (active) => [
            ...active,
            { id, label, message, startedAt, slow: false, cancel },
          ]),
          () =>
            SubscriptionRef.update(reads, (active) =>
              active.filter((entry) => entry.id !== id),
            ),
        );
        yield* SubscriptionRef.update(reads, (active) =>
          active.map((entry) =>
            entry.id === id ? { ...entry, slow: true } : entry,
          ),
        ).pipe(Effect.delay(slowAfter), Effect.forkScoped);
        return yield* Effect.raceFirst(
          read,
          Deferred.await(cancel).pipe(
            Effect.andThen(Effect.fail(Cancelled.make({}))),
          ),
        );
      }),
    );
