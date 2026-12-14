import { Effect, Option, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Mount, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { makeRadioGroup } from "effect/ui/kit";
import {
  skeleton,
  segmentedControlClasses,
} from "@effective-analytics/workbench-ui";
import { icon } from "@effective-analytics/ui-controls";
import { button, error } from "../../ui/primitives";
import { AtlasCanvas } from "./canvas";
import {
  Mode,
  atlasIndex,
  modes,
  selection,
  timeInterval,
  type Atlas,
  type Zone,
} from "./data";
import { AtlasSnapshot, atlasLoadError } from "./load";
import { atlasPickerAnchor, ZonePicker } from "./zone-picker";

const Message = UiSchema.TaggedEnum({
  ChangedMode: { mode: Mode },
  ChangedOrigin: { id: Schema.Int },
  ChangedDestination: { id: Schema.Int },
  Scrubbed: { period: Schema.Natural },
  ToggledPlayback: {},
  Ticked: { generation: Schema.Natural },
  CanvasFailed: {},
  Retry: {},
});
type Message = typeof Message.Type;

const Model = Schema.Struct({
  mode: Mode,
  originId: Schema.NullOr(Schema.Int),
  destinationId: Schema.NullOr(Schema.Int),
  period: Schema.NullOr(Schema.Natural),
  playing: Schema.Boolean,
  generation: Schema.Natural,
  canvasFailed: Schema.Boolean,
});
type Model = typeof Model.Type;

const Perspective = makeRadioGroup({ value: Mode });
const ReloadAtlas = Command.make("ReloadAtlas", {}, () =>
  AtlasSnapshot.invalidate({}).pipe(Effect.as(Component.noop)),
);

const zoneItem = (zone: Zone) => ({ value: String(zone.i), label: zone.n });

function atlasView(
  h: Html.H<Message>,
  model: Model,
  atlas: Atlas,
  mobile: boolean,
) {
  const { mode, playing } = model;
  const period = model.period ?? atlas.initialPeriod;
  const { origin, destination } = selection(
    atlas,
    model.originId,
    model.destinationId,
  );
  const interval = timeInterval(atlas, period);
  const tides = mode === "Taxi tides";
  const trip = destination
    ? origin.periods.get(period)?.get(destination.i)
    : undefined;
  const gap = origin.zone.d[period]!;
  const detail = tides
    ? `${origin.zone.n} · ${gap === 0 ? "Balanced" : `${Math.abs(gap)} more ${gap > 0 ? "pickups" : "drop-offs"} per hour`}`
    : destination
      ? `${origin.zone.n} → ${destination.n} · ${trip ? `${trip.minutes} min median · ${trip.trips.toLocaleString("en-US")} trips` : `Fewer than ${atlas.minimumTrips} trips`}`
      : `${origin.zone.n} · No published routes`;
  const description = tides
    ? "Height shows the average hourly difference."
    : mode === "Elastic city"
      ? "Distance from the center shows median ride time. Zone outlines are approximate."
      : "Denser streams show busier routes. The bold arc marks your selection.";

  return h.div.class("wb-card taxi-atlas").children(
    h.div.class("wb-panel-header").children(
      Perspective(h, {
        props: { value: mode, items: modes.map((value) => ({ value })) },
        onEmit: { Picked: ({ value }) => Message.ChangedMode({ mode: value }) },
        view: (group) =>
          group
            .root(
              h.div
                .class(segmentedControlClasses.group, "atlas-perspectives")
                .attr("aria-label", "Perspective"),
            )
            .children(
              modes.map((value) =>
                group
                  .radio({
                    element: h.button.class(segmentedControlClasses.option),
                    value,
                  })
                  .children(value),
              ),
            ),
      }),
      h.div
        .class(segmentedControlClasses.group, "atlas-route")
        .attrs({
          role: "group",
          "aria-label": tides ? "Selected origin" : "Selected route",
        })
        .children(
          ZonePicker(h, {
            key: "origin",
            props: {
              endpoint: "From",
              mobile,
              selected: zoneItem(origin.zone),
              items: [...atlas.origins.values()].map(({ zone }) =>
                zoneItem(zone),
              ),
            },
            onEmit: { Picked: ({ id }) => Message.ChangedOrigin({ id }) },
          }),
          !tides &&
            h.span
              .class("atlas-route-arrow")
              .attr("aria-hidden", "true")
              .children("→"),
          !tides &&
            ZonePicker(h, {
              key: "destination",
              props: {
                endpoint: "To",
                mobile,
                selected: destination && zoneItem(destination),
                items: origin.destinations.map(zoneItem),
              },
              onEmit: {
                Picked: ({ id }) => Message.ChangedDestination({ id }),
              },
            }),
        ),
      mobile &&
        h.div
          .id(atlasPickerAnchor)
          .class("atlas-picker-anchor")
          .attr("aria-hidden", "true"),
    ),
    h.canvas
      .attrs({ role: "img", "aria-label": `${mode} · ${interval} · ${detail}` })
      .onMount(
        Mount.map(
          AtlasCanvas({
            mode,
            period,
            originId: origin.zone.i,
            destinationId: destination?.i ?? null,
            playing,
          }),
          () => Message.CanvasFailed(),
        ),
      ),
    h.div.class("atlas-time").children(
      button(h, {
        label: icon(h, playing ? "pause" : "play"),
        onClick: Message.ToggledPlayback(),
        size: "icon",
      }).attr("aria-label", playing ? "Pause" : "Play"),
      h.label
        .attr("for", "atlas-time")
        .children((tides ? "Local time " : "Pickup time ") + interval),
      h.input
        .id("atlas-time")
        .attrs({
          type: "range",
          min: "0",
          max: String(atlas.lastPeriod),
          "aria-label": "Time of day",
          "aria-valuetext": interval,
        })
        .value(String(period))
        .on("input", ({ value }) =>
          Message.Scrubbed({ period: Number(value) }),
        ),
    ),
    h.div
      .class("wb-panel-footer")
      .children(
        h.output.children(detail),
        tides &&
          h.div
            .class("atlas-legend")
            .children(
              h.span.children("More pickups"),
              h.span.children("More drop-offs"),
            ),
        h.p.children(
          description,
          !tides && ` Only routes with ${atlas.minimumTrips}+ trips are shown.`,
        ),
      ),
  );
}

export const AtlasPage = Html.component({
  name: "AtlasPage",
  props: Schema.Struct({ mobile: Schema.Boolean }),
  restore: false,
  model: Model,
  message: Message,
  queries: {
    snapshot: { query: AtlasSnapshot, args: () => ({}), restore: false },
  },
})
  .make({
    init: () => ({
      mode: "Taxi tides",
      originId: null,
      destinationId: null,
      period: null,
      playing: false,
      generation: 0,
      canvasFailed: false,
    }),
    update: ($, event) => {
      const model = $.model;
      switch (event._tag) {
        case "CanvasFailed":
          return $.evolve({ canvasFailed: true, playing: false });
        case "Retry":
          return model.canvasFailed
            ? $.evolve({ canvasFailed: false })
            : $.run(ReloadAtlas.make());
        case "ChangedMode":
          return $.evolve({ mode: event.mode });
        case "ChangedDestination":
          return $.evolve({ destinationId: event.id });
      }
      const snapshot = Option.getOrUndefined(
        AsyncResult.value($.queries.snapshot),
      );
      if (!snapshot) return model;
      const atlas = atlasIndex(snapshot);
      const period = model.period ?? atlas.initialPeriod;
      switch (event._tag) {
        case "ChangedOrigin": {
          const { destination } = selection(
            atlas,
            model.originId,
            model.destinationId,
          );
          const next = selection(atlas, event.id, destination?.i ?? null);
          return $.evolve({
            originId: next.origin.zone.i,
            destinationId: next.destination?.i ?? null,
          });
        }
        case "Scrubbed":
          return $.evolve({
            period: Math.min(event.period, atlas.lastPeriod),
            playing: false,
          });
        case "ToggledPlayback":
          return model.playing
            ? $.evolve({ playing: false })
            : $.evolve({
                period: period === atlas.lastPeriod ? 0 : period,
                playing: atlas.lastPeriod > 0,
                generation: model.generation + 1,
              });
        case "Ticked":
          if (!model.playing || event.generation !== model.generation)
            return model;
          return $.evolve({
            period: period + 1,
            playing: period + 1 < atlas.lastPeriod,
          });
      }
    },
    subscriptions: ({ model: { playing, generation } }) =>
      playing
        ? [
            Subscription.make("AtlasPlayback", generation, () =>
              Stream.fromEffectRepeat(
                Effect.sleep("2 seconds").pipe(
                  Effect.as(Message.Ticked({ generation })),
                ),
              ),
            ),
          ]
        : [],
    view: (h, model) => {
      const retry = Message.Retry();
      if (model.canvasFailed)
        return error(h, "Unable to draw the atlas.", retry);
      return AsyncResult.matchWithError(h.queries.snapshot, {
        onInitial: () =>
          h.div.attr("aria-busy", "true").children(skeleton(h, "100%", "60vh")),
        onError: (message) => error(h, message, retry),
        onDefect: () => error(h, atlasLoadError, retry),
        onSuccess: ({ value }) =>
          atlasView(h, model, atlasIndex(value), h.props.mobile),
      });
    },
  })
  .pipe(Component.provide(AtlasSnapshot.layer));
