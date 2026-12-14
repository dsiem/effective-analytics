import { Clock, Effect, Schema, Stream } from "effect";
import { Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import type { Filters } from "@effective-analytics/taxi-contracts/filters";
import { button, card, type H } from "./primitives";

const Events = UiSchema.TaggedEnum({ Cancel: {} });
const Message = UiSchema.TaggedEnum({
  Tick: { seconds: Schema.Int },
  Cancel: {},
});

const Progress = Html.component({
  name: "ReportProgress",
  restore: false,
  model: Schema.Int,
  message: Message,
  events: Events,
}).make({
  init: () => 0,
  subscriptions: () => [
    Subscription.make("ReportElapsed", 0, () =>
      Stream.unwrap(
        Effect.map(Clock.currentTimeNanos, (start) =>
          Stream.tick("1 second").pipe(
            Stream.mapEffect(() => Clock.currentTimeNanos),
            Stream.map((now) =>
              Message.Tick({ seconds: Number((now - start) / 1_000_000_000n) }),
            ),
          ),
        ),
      ),
    ),
  ],
  update: {
    Tick: (_, { seconds }) => seconds,
    Cancel: ($) => $.emit(Events.Cancel()),
  },
  view: (h, seconds) =>
    card(
      h,
      [
        h.div.children(
          h.p
            .attr("role", "status")
            .children(
              seconds < 30
                ? "Loading…"
                : "Still loading. Try a shorter date range if this takes too long.",
            ),
          h.span
            .attr("role", "timer")
            .class("tabular-nums")
            .children(
              Math.floor(seconds / 60) +
                ":" +
                String(seconds % 60).padStart(2, "0"),
            ),
        ),
        button(h, { label: "Cancel", onClick: Message.Cancel() }),
      ],
      "wb-loading",
    ),
});

export const reportProgress = <M>(h: H<M>, filters: Filters, cancel: M) =>
  Progress(h, {
    key: JSON.stringify(filters),
    onEmit: { Cancel: () => cancel },
  });

export const cancelledReport = <M>(h: H<M>, retry: M) =>
  card(
    h,
    [
      h.p.attr("role", "status").children("Loading cancelled."),
      button(h, { label: "Try again", onClick: retry, className: "mt-3" }),
    ],
    "p-8 text-center",
  );
