import {
  Cancelled,
  pendingQuery,
  queryFailure,
} from "@effective-analytics/workbench-ui/query-progress";
import { tableSkeleton } from "@effective-analytics/workbench-ui";
import { AsyncResult } from "effect/reactivity";

import { Html } from "effect/ui/html";
import { Option, Schema } from "effect";
import {
  interactiveTable,
  emptyQuery,
  type InteractiveTableColumn,
  type TableField,
} from "@effective-analytics/table";
import {
  defaultTripLimit,
  maxTripRefinementLength,
  refineTrips,
  decodeRefinement,
  TripField,
  TripRefinement,
  TripSort,
  type TripSummary,
} from "@effective-analytics/taxi-contracts/trips";
import { money, formatInteger, formatTripCount } from "../../lib/format";
import { icon, selectField } from "@effective-analytics/ui-controls";
import { alert, badge, button, type Child, card } from "../../ui/primitives";
import { type Model, previewRows, visibleRows } from "./model";
import { Message as M } from "./messages";

type H = Html.H<typeof M.Type>;

const sortLabels = {
  newest: "Latest pickup",
  fare: "Highest fare",
  distance: "Longest distance",
} satisfies Record<typeof TripSort.Type, string>;
const decodeSort = Schema.decodeUnknownSync(TripSort);
const limit = formatInteger(defaultTripLimit);

function tripActions(h: H, trip: TripSummary, counts: Model["commentCounts"]) {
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
  return h.div.class("trip-row-actions").children(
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
  );
}

type FieldId = typeof TripField.Type;
const fieldId = Schema.decodeUnknownSync(TripField);
function readField(row: TripSummary, id: string) {
  return String(row[fieldId(id)]);
}

function tripColumns(rows: readonly TripSummary[], editing?: string) {
  function field(
    id: FieldId,
    label: string,
    kind: TableField["kind"],
    unit?: string,
  ): TableField {
    return {
      id,
      label,
      kind,
      ...(unit ? { unit } : {}),
      values: editing === id ? rows.map((row) => String(row[id])) : [],
    };
  }
  function column(
    primary: TableField,
    text: InteractiveTableColumn<TripSummary>["text"],
    label = primary.label,
    ...extra: TableField[]
  ): InteractiveTableColumn<TripSummary> {
    return {
      id: primary.id,
      label,
      fields: [primary, ...extra],
      value: readField,
      text,
    };
  }
  return [
    column(field("pickup_at", "Pickup time", "date"), (trip) => trip.pickup_at),
    column(
      field("pickup_zip", "Pickup ZIP", "text"),
      (trip) => trip.pickup_zip + " → " + trip.dropoff_zip,
      "Route · ZIP codes",
      field("dropoff_zip", "Drop-off ZIP", "text"),
    ),
    column(
      field("dropoff_at", "Drop-off time", "date"),
      (trip) => trip.dropoff_at,
    ),
    column(
      field("distance", "Distance", "number", "mi"),
      (trip) => trip.distance.toFixed(2) + " mi",
    ),
    column(
      field("duration", "Duration", "number", "min"),
      (trip) => trip.duration.toFixed(1) + " min",
    ),
    column(field("fare", "Fare", "number", "$"), (trip) => money(trip.fare, 2)),
  ];
}

const valid = Schema.is(TripRefinement);
const refinement = Schema.decodeUnknownSync(TripRefinement);
function trips(
  h: H,
  model: Model,
  sort: typeof TripSort.Type,
  refine?: string,
): Child<typeof M.Type>[] {
  const { preview } = model.list;
  const loaded = previewRows(preview);
  const previous = loaded.length ? null : model.previousOrder;
  const rows = previous
    ? visibleRows({ ...model, list: previous.list })
    : visibleRows(model);
  const rules = refine || model.localQuery;
  const query = rules ? decodeRefinement(rules) : emptyQuery;
  const draft = model.draft;
  const columns = tripColumns(
    loaded,
    draft?._tag === "Filter" ? draft.rule.field : undefined,
  );
  const preset =
    draft?._tag === "Sort" && draft.preset ? decodeSort(draft.preset) : sort;
  const change = (scope: "preview" | "refine", rules: string, order = sort) =>
    M.ChangeTable({ scope, rules, sort: order });
  const controls = interactiveTable(h, rows, {
    tools: model.tools,
    change: (tools) => M.ChangeTools({ tools }),
    remote: !!refine,
    hideEmptyGrid: true,
    columns,
    facetValues: (id, other) =>
      refineTrips(loaded, refinement(other)).map((row) => readField(row, id)),
    actions: {
      label: "Comments",
      cell: (row) => tripActions(h, row, model.commentCounts),
    },
    grid: {
      caption: "Matching trips",
      key: (trip) => "trip-" + trip.trip_id,
      scroll: "page",
      virtual: {
        dataset: JSON.stringify([model.list.loadGeneration, model.localQuery]),
        itemSize: 44,
        onScroll: ({ first, last }) =>
          M.TripsScrolled({
            generation: model.list.loadGeneration,
            visible: { first, last },
          }),
      },
      loading: preview._tag === "Loading",
      region: (div) =>
        div
          .attr("inert", previous ? "" : undefined)
          .class("wb-table-pin-last-column")
          .attr("role", "region")
          .attr("aria-label", "Scrollable trip records"),
    },
    query,
    draft: model.draft,
    maxFilters: 12,
    skipHeaderTabStops: true,
    ...(!refine
      ? {
          previewCount: (next: typeof emptyQuery) => {
            const matching = refineTrips(
              loaded,
              refinement({ ...next, sorts: [] }),
            ).length;
            return (
              formatInteger(matching) +
              " of " +
              formatInteger(loaded.length) +
              " loaded trips match"
            );
          },
        }
      : {}),
    sortExtra: h.div.class("trip-default-order").children(
      h.div.class("trip-default-choice").children(
        "Default order",
        selectField(h, "Default order", preset, sortLabels, (value) =>
          draft?._tag === "Sort"
            ? M.EditTable({ draft: { ...draft, preset: value } })
            : undefined,
        ),
      ),
      h.small.children(
        refine
          ? `Changing the default reloads up to ${limit} trips. Custom sorts take priority.`
          : `Changing the default reloads up to ${limit} trips in this order. Custom sorts apply after loading.`,
      ),
    ),
    fallback: {
      field: sort === "newest" ? "pickup_at" : sort,
      direction: "desc",
    },
    edit: (draft) => M.EditTable({ draft }),
    validate: (next) => {
      const text = JSON.stringify(next);
      if (text.length > maxTripRefinementLength)
        return `Filters and sorting exceed the ${formatInteger(maxTripRefinementLength)}-character limit. Shorten or remove a filter and try again.`;
      return valid(next)
        ? undefined
        : "Check the values or shorten the filter. Select up to 50 ZIP codes per rule.";
    },
    apply: (next, preset) => {
      const value =
        next.filters.length || next.sorts.length ? JSON.stringify(next) : "";
      return change(
        refine ? "refine" : "preview",
        value,
        preset ? decodeSort(preset) : sort,
      );
    },
  });
  const filtering = query.filters.some((rule) => !rule.disabled);
  const sorting = query.sorts.length > 0;
  const warehouseAction = filtering
    ? sorting
      ? "Filter and sort all trips"
      : "Apply filters to all trips"
    : "Sort all trips";
  const partial = preview._tag === "Ready" && preview.hasMoreMatches;
  const scope = refine
    ? `Rules apply before the ${limit}-trip limit. Edits rerun the query.`
    : partial
      ? "Filters and sorting use loaded trips only"
      : null;
  const count = formatInteger(rows.length);
  const label = previous
    ? "Showing previous order"
    : model.localQuery
      ? count + " of " + formatInteger(loaded.length) + " loaded"
      : preview._tag === "Ready"
        ? preview.hasMoreMatches
          ? `${count} shown · more match`
          : formatTripCount(rows.length)
        : rows.length
          ? `${count} loaded`
          : null;
  const counts = model.commentCounts.data;
  const previewFailed = preview._tag === "Failed";
  const issue = previewFailed ? preview.error : undefined;
  const loadError = Schema.is(Cancelled)(issue) ? undefined : issue;
  const cancelled = previewFailed && loadError === undefined;
  const countError = Option.getOrUndefined(AsyncResult.error(counts));

  return [
    card(
      h,
      [
        h.div.class("wb-panel-header").children(
          h.div.class("trip-result-summary").children(
            h.h2.children("Matching trips"),
            ...(label ? [badge(h, label)] : []),
            ...(rules ||
            (partial && (draft || model.tools.inspector?._tag === "Explore"))
              ? [
                  h.div.class("trip-scope").children(
                    ...(scope
                      ? [h.span.attr("role", "status").children(scope)]
                      : []),
                    ...(rules && (refine || filtering || sorting)
                      ? [
                          h.button
                            .attr("type", "button")
                            .attr(
                              "title",
                              refine
                                ? "Reload the original trips and apply these rules locally"
                                : "Apply the table rules within the workspace dates and ZIP before the " +
                                    limit +
                                    "-trip limit. Further changes rerun the query.",
                            )
                            .disabled(!!model.draft)
                            .on(
                              "click",
                              refine
                                ? change("preview", refine)
                                : change("refine", model.localQuery),
                            )
                            .children(
                              refine ? "Use loaded trips" : warehouseAction,
                            ),
                        ]
                      : []),
                  ),
                ]
              : []),
          ),
          controls.buttons,
        ),
        controls.panel,
        controls.body([
          ...(previewFailed || countError
            ? [
                h.div
                  .key("records-retry")
                  .class("flex items-start justify-between gap-3 px-4 py-3")
                  .children(
                    h.div
                      .class("min-w-0 space-y-2")
                      .children(
                        ...(cancelled
                          ? [
                              h.p
                                .attr("role", "status")
                                .children("Loading cancelled."),
                            ]
                          : []),
                        ...(loadError ? [alert(h, loadError)] : []),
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
          ...(preview._tag === "Loading" && !previous
            ? [
                h.div
                  .attr("aria-busy", "true")
                  .children(
                    tableSkeleton(
                      h,
                      [...columns.map((column) => column.label), "Comments"],
                      loaded.length ? 2 : 10,
                      !loaded.length,
                    ),
                  ),
              ]
            : preview._tag === "Ready" && rows.length === 0
              ? [
                  h.p
                    .class("p-14 wb-muted text-center")
                    .children(
                      rules
                        ? "No trips match these rules" +
                            (refine ? "" : " in the loaded preview") +
                            ". Edit a filter or reset the table."
                        : "No pickups here. Try another ZIP code or a wider date range.",
                    ),
                ]
              : []),
        ]),
      ],
      "trip-records",
    )
      .attrs(controls.scope)
      .attr("aria-busy", preview._tag === "Loading" ? "true" : "false"),
    ...(loadError
      ? [
          queryFailure(
            h,
            "Trip records",
            typeof loadError === "string" ? loadError : loadError.message,
            M.ReloadRecords(),
          ),
        ]
      : []),
    ...(preview._tag === "Loading"
      ? [
          pendingQuery(
            h,
            "trip records",
            String(model.list.loadGeneration),
            M.CancelRecords({ generation: model.list.loadGeneration }),
          ),
        ]
      : []),
  ];
}

export const tripsView = (h: H, model: Model) =>
  h.div
    .class("contents")
    .children(trips(h, model, model.query.sort, model.query.refine));
