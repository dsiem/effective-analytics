import { AsyncResult } from "effect/reactivity";
import { recordGrid } from "@dsiem/workbench-ui/record-explorer";
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { makeSelect, Menu, ScrollArea } from "@effect/ui-kit";
import { Option, Schema } from "effect";
import type { TripSummary } from "@dsiem/taxi-contracts/trips";
import { money, formatInteger } from "../../lib/format";
import { icon } from "../../ui/icons";
import { alert, badge, button, type Child, card } from "../../ui/primitives";
import { type Model, previewRows, Sort } from "./model";
import { Message as M } from "./messages";

type H = Html.H<typeof M.Type>;

const sortLabels = {
  newest: "Latest pickup",
  fare: "Highest fare",
  distance: "Longest distance",
} satisfies Record<typeof Sort.Type, string>;
const decodeSort = Schema.decodeUnknownSync(Sort);
const SortSelect = makeSelect({ value: Sort });

function tripCells(h: H, trip: TripSummary, counts: Model["commentCounts"]) {
  const loaded = Option.getOrUndefined(AsyncResult.value(counts.data));
  const count =
    loaded && Object.hasOwn(loaded, trip.trip_id)
      ? loaded[trip.trip_id]
      : undefined;
  const countLabel =
    count === undefined
      ? counts.data.waiting
        ? "Loading comment count"
        : AsyncResult.isFailure(counts.data)
          ? "Comment count unavailable"
          : "View comments"
      : `${formatInteger(count)} ${count === 1 ? "comment" : "comments"}`;
  return [
    trip.pickup_at,
    `${trip.pickup_zip} → ${trip.dropoff_zip}`,
    trip.dropoff_at,
    `${trip.distance.toFixed(2)} mi`,
    `${trip.duration.toFixed(1)} min`,
    money(trip.fare, 2),
    h.div.class("trip-row-actions").children(
      button(h, {
        label: h.span
          .class("trip-comment-count")
          .children(
            icon(h, "message-square"),
            count === undefined ? "–" : formatInteger(count),
          ),
        onClick: M.InspectComments({ trip }),
        className: `trip-comments-button${count ? " has-comments" : ""}`,
        variant: "ghost",
      })
        .attr("tabindex", "0")
        .attr("title", `${countLabel} · Open conversation`)
        .attr(
          "aria-label",
          `${countLabel} for trip ${trip.pickup_at} from ${trip.pickup_zip} to ${trip.dropoff_zip}`,
        ),
      button(h, {
        label: icon(h, "chevron-right"),
        onClick: M.InspectTrip({ trip }),
        className: "trip-details-button",
        variant: "ghost",
      })
        .attr("tabindex", "0")
        .attr("title", "View record details")
        .attr(
          "aria-label",
          `Details and comments for trip ${trip.pickup_at} from ${trip.pickup_zip} to ${trip.dropoff_zip}`,
        ),
    ),
  ];
}

function tripTable(h: H, model: Model, rows: readonly TripSummary[]) {
  return ScrollArea(h, {
    view: (area) =>
      area.root(h.div.class("trip-scroll-area")).children(
        recordGrid(h, rows, {
          caption: "Matching trips",
          headers: [
            "Pickup time",
            "Route · ZIP codes",
            "Drop-off time",
            "Distance",
            "Duration",
            "Fare",
            "Comments",
          ],
          key: (trip) => `trip-${trip.trip_id}`,
          cells: (trip) => tripCells(h, trip, model.commentCounts),
          virtual: {
            dataset: String(model.list.loadGeneration),
            itemSize: 44,
            onScroll: ({ first, last }) =>
              M.TripsScrolled({
                generation: model.list.loadGeneration,
                visible: { first, last },
              }),
          },
          loading: model.list.preview._tag === "Loading",
          region: (div) =>
            area.viewport(
              div
                .attr("role", "region")
                .attr("aria-label", "Scrollable trip records"),
            ),
        }),
      ),
  });
}

const MenuMessage = UiSchema.TaggedEnum({
  Opened: {},
  Closed: {},
  Picked: { sort: Sort },
});
const MenuEvent = UiSchema.TaggedEnum({ Selected: { sort: Sort } });
const SortControl = Html.component({
  name: "TripSort",
  restore: false,
  props: Schema.Struct({ sort: Sort, mobile: Schema.Boolean }),
  model: Schema.Boolean,
  message: MenuMessage,
  events: MenuEvent,
}).make({
  init: () => false,
  update: {
    Opened: () => true,
    Closed: () => false,
    Picked: ($, { sort }) => $.set(false).emit(MenuEvent.Selected({ sort })),
  },
  view: (h, open) => {
    const items = Sort.literals.map((value) => ({
      value,
      label: sortLabels[value],
    }));
    if (!h.props.mobile) {
      return SortSelect(h, {
        props: {
          open,
          items,
          value: h.props.sort,
          alignItemWithTrigger: false,
          side: "bottom",
          align: "end",
          sideOffset: 8,
          modal: false,
        },
        onEmit: {
          RequestedOpen: () => MenuMessage.Opened(),
          RequestedClose: () => MenuMessage.Closed(),
          Picked: ({ value }) =>
            typeof value === "string"
              ? MenuMessage.Picked({ sort: value })
              : undefined,
          Settled: () => undefined,
        },
        view: (select) =>
          h.div.class("sort-control").children(
            select.label(h.div.class("muted text-sm")).children("Sort by"),
            select
              .trigger(h.button.class("input sort-select"))
              .children(
                select.value(h.span),
                select
                  .icon(h.span.class("sort-select-icon"))
                  .children(icon(h, "chevron-down")),
              ),
            select.positioner(h.div).children(
              select.popup(h.div.class("action-menu")).children(
                items.map(({ value, label }) =>
                  select
                    .item({
                      element: h.div.class("action-menu-option"),
                      value,
                    })
                    .children(
                      select.itemText(h.div).children(label),
                      select
                        .itemIndicator({ element: h.span, value })
                        ?.children(icon(h, "check")),
                    ),
                ),
              ),
            ),
          ),
      });
    }
    return Menu(h, {
      props: {
        open,
        items: items.map((item) => ({
          ...item,
          checked: item.value === h.props.sort,
        })),
        align: "end",
        sideOffset: 8,
      },
      onEmit: {
        RequestedOpen: () => MenuMessage.Opened(),
        RequestedClose: () => MenuMessage.Closed(),
        Settled: () => undefined,
        Highlighted: () => undefined,
        RequestedQuery: () => undefined,
        Picked: ({ value }) => MenuMessage.Picked({ sort: decodeSort(value) }),
      },
      view: (menu) =>
        h.div.children(
          menu
            .trigger({
              element: h.button
                .class("btn btn-outline trip-sort-trigger")
                .attr(
                  "aria-label",
                  `Sort trips, currently ${sortLabels[h.props.sort]}`,
                ),
            })
            .children(icon(h, "arrow-down-up")),
          menu.positioner(h.div).children(
            menu.popup(h.div.class("action-menu")).children(
              menu.radioGroup(h.div).children(
                Sort.literals.map((value) =>
                  menu
                    .radioItem({
                      closeOnClick: true,
                      element: h.div.class("action-menu-option"),
                      value,
                    })
                    .children(
                      h.span.class("flex-1").children(sortLabels[value]),
                      menu
                        .radioItemIndicator({ element: h.span, value })
                        ?.children(icon(h, "check")),
                    ),
                ),
              ),
            ),
          ),
        ),
    });
  },
});
function trips(
  h: H,
  model: Model,
  sort: typeof Sort.Type,
  mobile: boolean,
): Child<typeof M.Type>[] {
  const { preview } = model.list;
  const rows = previewRows(preview);
  const count = formatInteger(rows.length);
  const label =
    preview._tag === "Ready"
      ? preview.hasMoreMatches
        ? `${count} shown · more match`
        : rows.length === 1
          ? "1 trip"
          : `${count} trips`
      : rows.length
        ? `${count} loaded`
        : null;
  const counts = model.commentCounts.data;
  const previewFailed = preview._tag === "Failed";
  const countError = Option.getOrUndefined(AsyncResult.error(counts));

  return [
    card(
      h,
      [
        h.div.class("panel-header trip-records-header border-b").children(
          h.div
            .class("flex items-center gap-3")
            .children(
              h.h2.children("Matching trips"),
              ...(label ? [badge(h, label)] : []),
            ),
          SortControl(h, {
            props: { sort, mobile },
            onEmit: {
              Selected: ({ sort }) => M.SortTrips({ sort }),
            },
          }),
        ),
        ...(rows.length
          ? [
              h.div
                .class("trip-grid-wrap")
                .children(
                  h.p
                    .class("trip-scroll-help")
                    .children("Scroll horizontally to see all columns."),
                  tripTable(h, model, rows),
                ),
            ]
          : []),
        ...(previewFailed || countError
          ? [
              h.div
                .key("records-retry")
                .class("flex items-start justify-between gap-3 px-4 py-3")
                .children(
                  h.div
                    .class("min-w-0 space-y-2")
                    .children(
                      ...(previewFailed ? [alert(h, preview.error)] : []),
                      ...(countError ? [alert(h, countError)] : []),
                    ),
                  button(h, {
                    label: "Try again",
                    onClick: previewFailed
                      ? M.ReloadRecords()
                      : M.RetryCommentCounts(),
                    busy: !previewFailed && counts.waiting,
                    className: "shrink-0",
                  }),
                ),
            ]
          : []),
        ...(preview._tag === "Loading"
          ? rows.length
            ? [
                h.p
                  .class("trip-refine")
                  .attr("role", "status")
                  .children("Loading trip records…"),
              ]
            : [
                h.div
                  .class("loading")
                  .children(h.p.attr("role", "status").children("Loading…")),
              ]
          : preview._tag === "Ready" && rows.length === 0
            ? [
                h.p
                  .class("p-14 muted text-center")
                  .children(
                    "No pickups here. Try another ZIP code or a wider date range.",
                  ),
              ]
            : []),
      ],
      "trip-records",
    ),
  ];
}

export const tripsView = (
  h: H,
  model: Model,
  { sort, mobile }: { sort: typeof Sort.Type; mobile: boolean },
) => h.div.class("contents").children(trips(h, model, sort, mobile));
