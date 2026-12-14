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
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import type { H } from "./primitives.js";

const revealAfter = "400 millis";
const slowThreshold = 30;
const activityClock = Stream.tick("1 second").pipe(
  Stream.mapEffect(() => Clock.currentTimeNanos),
);
const elapsedSeconds = (start: bigint, now: bigint) =>
  Number((now - start) / 1_000_000_000n);
export const Notice = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  message: Schema.String,
  elapsedSeconds: Schema.Int,
  slow: Schema.Boolean,
  visible: Schema.Boolean,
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
>()("@effective-analytics/workbench-ui/Reads") {}
export const notices = Stream.unwrap(
  Effect.map(Reads, SubscriptionRef.changes),
).pipe(
  // One clock for all pending reads. Recompute from the start after a background tab resumes.
  Stream.switchMap((active) => {
    if (!active.length) return Stream.succeed([]);
    return activityClock.pipe(
      Stream.map((now) =>
        active.map(({ id, label, message, slow, visible, startedAt }) => ({
          id,
          label,
          message,
          slow,
          visible,
          elapsedSeconds: elapsedSeconds(startedAt, now),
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
      slowAfter = slowThreshold * 1000,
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
            {
              id,
              label,
              message,
              startedAt,
              visible: false,
              slow: false,
              cancel,
            },
          ]),
          () =>
            SubscriptionRef.update(reads, (active) =>
              active.filter((entry) => entry.id !== id),
            ),
        );
        const mark = (flag: "visible" | "slow", delay: Duration.Input) =>
          SubscriptionRef.update(reads, (active) =>
            active.map((entry) =>
              entry.id === id ? { ...entry, [flag]: true } : entry,
            ),
          ).pipe(Effect.delay(delay), Effect.forkScoped);
        yield* mark("visible", revealAfter);
        yield* mark("slow", slowAfter);
        return yield* Effect.raceFirst(
          read,
          Deferred.await(cancel).pipe(
            Effect.andThen(Effect.fail(Cancelled.make({}))),
          ),
        );
      }),
    );

export function querySnackbar<M>(
  h: H<M>,
  reads: readonly (typeof Notice.Type)[],
  cancel: (id: string) => M,
  warming = false,
) {
  const active = reads.filter((read) => read.visible);
  if (!active.length) return h.div.class("contents");
  const spinner = () => h.span.class("wb-spinner").attr("aria-hidden", "true");
  const rows = active.map(({ id, label, message, slow, elapsedSeconds }) =>
    h.div
      .key(id)
      .class("wb-read-notice")
      .children(
        active.length === 1 ? spinner() : null,
        h.div
          .class("wb-read-message")
          .children(
            h.span.attr("role", "status").children(message),
            slow && !warming
              ? h.small.children(
                  "Taking longer than usual. Try narrowing your filters.",
                )
              : null,
          ),
        elapsedSeconds >= 5
          ? h.span
              .class("wb-read-time")
              .attr("role", "timer")
              .attr("aria-label", `Elapsed time for ${label}`)
              .children(elapsedTime(elapsedSeconds))
          : null,
        h.button
          .attr("type", "button")
          .attr("aria-label", `Cancel loading ${label}`)
          .on("click", cancel(id))
          .children("Cancel"),
      ),
  );
  return h.section
    .class("wb-read-notices")
    .attr("aria-label", "Query progress")
    .children(
      warming
        ? h.div
            .class("wb-read-heading")
            .attr("role", "status")
            .children("SQL warehouse is starting…")
        : null,
      active.length === 1
        ? rows
        : h.details.children(
            h.summary.children(spinner(), ` ${active.length} queries running`),
            ...rows,
          ),
    );
}

// A routed panel already owns its request and cancellation. Its clock only
// lives while the panel is pending, keyed by the current request.
const Event = UiSchema.TaggedEnum({ Cancel: {} });
const Message = UiSchema.TaggedEnum({
  Tick: { seconds: Schema.Int },
  Cancel: {},
});
const Pending = Html.component({
  name: "PendingQuery",
  props: Schema.Struct({ label: Schema.String }),
  model: Schema.NullOr(Schema.Int),
  message: Message,
  events: Event,
  restore: false,
}).make({
  init: () => null,
  subscriptions: () => [
    Subscription.make("Elapsed", 0, () =>
      Stream.unwrap(
        Effect.gen(function* () {
          const start = yield* Clock.currentTimeNanos;
          yield* Effect.sleep(revealAfter);
          return activityClock.pipe(
            Stream.map((now) =>
              Message.Tick({ seconds: elapsedSeconds(start, now) }),
            ),
          );
        }),
      ),
    ),
  ],
  update: {
    Tick: (_, { seconds }) => seconds,
    Cancel: ($) => $.emit(Event.Cancel()),
  },
  view: (h, seconds) => {
    const { label } = h.props;
    return querySnackbar(
      h,
      seconds === null
        ? []
        : [
            {
              id: label,
              label,
              message: `Loading ${label}…`,
              visible: true,
              slow: seconds >= slowThreshold,
              elapsedSeconds: seconds,
            },
          ],
      () => Message.Cancel(),
    );
  },
});

export const pendingQuery = <M>(
  h: H<M>,
  label: string,
  key: string,
  cancel: M,
) => Pending(h, { key, props: { label }, onEmit: { Cancel: () => cancel } });

const FailureAction = UiSchema.TaggedEnum({ Dismiss: {}, Retry: {} });
const Retry = UiSchema.TaggedEnum({ Retry: {} });
const FailedQuery = Html.component({
  name: "FailedQuery",
  props: Schema.Struct({ label: Schema.String, detail: Schema.String }),
  model: Schema.Boolean,
  restore: false,
  message: FailureAction,
  events: Retry,
}).make({
  init: () => false,
  update: { Dismiss: () => true, Retry: ($) => $.emit(Retry.Retry()) },
  view: (h, dismissed) =>
    dismissed
      ? h.div.class("contents")
      : h.section
          .class("wb-read-notices")
          .attr("aria-label", "Query failed")
          .children(
            h.div
              .class("wb-read-notice")
              .children(
                h.div
                  .class("wb-read-message")
                  .children(
                    h.strong.children(h.props.label + " failed"),
                    h.details
                      .class("wb-read-details")
                      .children(
                        h.summary.children("Details"),
                        h.p.children(h.props.detail),
                      ),
                  ),
                h.button
                  .attr("type", "button")
                  .on("click", FailureAction.Retry())
                  .children("Retry"),
                h.button
                  .attr("type", "button")
                  .attr("aria-label", "Dismiss notification")
                  .on("click", FailureAction.Dismiss())
                  .children("×"),
              ),
          ),
});
export const queryFailure = <M>(
  h: H<M>,
  label: string,
  detail: string,
  retry: M,
) =>
  FailedQuery(h, { props: { label, detail }, onEmit: { Retry: () => retry } });
