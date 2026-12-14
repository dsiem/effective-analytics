import {
  attribution,
  byline,
} from "@effective-analytics/workbench-ui/saved-filters";
import type { Notice } from "../../lib/request-state";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { SavedFilter } from "@effective-analytics/taxi-contracts/saved-filters";
import { filterSummary } from "../../domain/filter-summary";
import { dateLabel } from "../../lib/format";
import { icon } from "@effective-analytics/ui-controls";
import { alert, button, type Child, error, loading } from "../../ui/primitives";
import { filterOption, filterPicker } from "../../ui/filter-picker";
import type { Model } from "./browser-model";
import {
  resultId,
  searchId,
  shortcutGroups,
  visibleSavedFilters,
} from "./picker";
import type { Html } from "effect/ui/html";
type H = Html.H<import("../filters/toolbar-message").ToolbarMessage>;
import { Message as M, savedFilterWrite } from "./messages";
import { SavedFilterRowMenu } from "./row-menu";
import { type SavedFilterResults, writes } from "./workflow";

import {
  LeftLoadMore,
  LoadMoreFilters,
  RefreshSavedFilters,
} from "../filters/toolbar-message";

type PickerModel = Model & {
  readonly results: SavedFilterResults;
  readonly selected: Pick<SavedFilter, "id" | "title"> | null;
  readonly customFilters: boolean;
  readonly canSave: boolean;
  readonly mutationBusy: boolean;
  readonly mutationError: Notice;
};
const allTripsId = "saved-filter-all-trips";

function filterRow(
  h: H,
  model: PickerModel,
  options: {
    readonly savedFilter: SavedFilter;
    readonly selected: boolean;
    readonly previousId: string;
    readonly next: SavedFilter | undefined;
  },
) {
  const { savedFilter } = options;
  const pin = savedFilter.is_owner
    ? button(h, {
        label: icon(h, savedFilter.pinned ? "pin" : "pin-off"),
        onClick: savedFilterWrite(writes.Message.Pin({ row: savedFilter })),
        busy: model.mutationBusy,
        size: "icon",
        variant: "ghost",
      }).attr(
        "aria-label",
        `${savedFilter.pinned ? "Unpin" : "Pin"} ${savedFilter.title}`,
      )
    : savedFilter.pinned
      ? h.span
          .class("inline-flex items-center px-2 wb-muted")
          .attrs({ role: "img", "aria-label": "Pinned", title: "Pinned" })
          .children(icon(h, "pin"))
      : null;
  return h.div.key(savedFilter.id).children(
    filterOption(h, {
      title: savedFilter.title,
      accessibleLabel: `Apply saved filters for ${savedFilter.title}`,
      byline: byline(h, savedFilter),
      summary: filterSummary(h, savedFilter.filters),
      description: savedFilter.body,
      selected: options.selected,
      onSelect: M.ApplySavedFilter({ savedFilter }),
      id: resultId(savedFilter.id),
      detail: `${attribution(savedFilter)}. ${dateLabel(savedFilter.filters)}. Pickup ZIP ${savedFilter.filters.zip ?? "all areas"}. ${savedFilter.body}`,
      onArrow: (key) => {
        if (key === "ArrowUp")
          return M.MovedSavedFilterPickerFocus({
            id: options.previousId,
          });
        if (key === "ArrowDown" && options.next)
          return M.MovedSavedFilterPickerFocus({
            id: resultId(options.next.id),
          });
        return undefined;
      },
      actions: [
        ...(pin ? [pin] : []),
        SavedFilterRowMenu(h, {
          props: {
            savedFilterId: savedFilter.id,
            isOwner: savedFilter.is_owner,
            title: savedFilter.title,
            disabled: model.mutationBusy,
          },
          onEmit: {
            Picked: ({ action }) =>
              savedFilterWrite(writes.Message[action]({ row: savedFilter })),
          },
        }),
      ],
    }),
  );
}

function quickFilters(
  h: H,
  model: PickerModel,
  renderedRows: Child<import("../filters/toolbar-message").ToolbarMessage>[],
): Child<import("../filters/toolbar-message").ToolbarMessage>[] {
  if (AsyncResult.isWaiting(model.shortcuts))
    return [loading(h, "Loading pinned and recent filters…")];
  const loadError = Option.getOrUndefined(AsyncResult.error(model.shortcuts));
  if (loadError) return [error(h, loadError, M.LoadSavedFilterShortcuts())];
  const groups = shortcutGroups(model);
  let offset = 0;
  return groups.length
    ? groups.map((group) => {
        const start = offset;
        offset += group.rows.length;
        return h.div
          .key(group.title)
          .children(
            h.h3.class("filter-picker-count").children(group.title),
            ...renderedRows.slice(start, offset),
          );
      })
    : [
        h.div
          .class("filter-picker-empty")
          .children(
            h.h3.children("No saved filters"),
            h.p
              .class("wb-muted text-sm mt-2")
              .children("Save pickup dates and a ZIP to use them again."),
          ),
      ];
}

function matchingFilters(
  h: H,
  model: PickerModel,
  renderedRows: Child<import("../filters/toolbar-message").ToolbarMessage>[],
): Child<import("../filters/toolbar-message").ToolbarMessage>[] {
  const data = Option.getOrUndefined(AsyncResult.value(model.results));
  const busy =
    AsyncResult.isWaiting(model.results) || data?.more._tag === "Loading";
  const problem =
    data?.more._tag === "Failed"
      ? data.more.error
      : Option.getOrUndefined(AsyncResult.error(model.results));
  const hasMore = data && data.more._tag !== "End";
  if (busy && !data) return [loading(h, "Searching saved filters…")];
  if (problem && !data)
    return [error(h, problem, RefreshSavedFilters.make({}))];
  const rows = data?.items ?? [];
  return [
    h.p
      .class("filter-picker-count")
      .attr("aria-live", "polite")
      .attr("role", "status")
      .children(
        `${rows.length} ${model.pickerMode === "Search" ? "matching " : "saved "}${rows.length === 1 ? "filter" : "filters"} shown${hasMore ? " · more available" : ""}`,
      ),
    ...renderedRows,
    ...(!busy && !problem && !rows.length
      ? [
          h.div.class("filter-picker-empty").children(
            h.h3.children("No matching filters"),
            h.p
              .class("wb-muted text-sm mt-2")
              .children(
                "Try a creator’s name or email, a finding, a date, or a pickup ZIP.",
              ),
            button(h, {
              label: "Clear search",
              onClick: M.ShowSavedFilterShortcuts(),
              size: "small",
              className: "mt-3",
            }),
          ),
        ]
      : []),
    ...(problem ? [alert(h, problem)] : []),
    ...(hasMore || problem
      ? [
          button(h, {
            label: busy
              ? "Loading filters…"
              : problem
                ? "Retry loading filters"
                : "Load more filters",
            onClick: hasMore
              ? LoadMoreFilters.make({})
              : RefreshSavedFilters.make({}),
            busy,
            className: "w-full mt-2",
          })
            .key("load-saved-filters")
            .on("blur", LeftLoadMore.make({})),
        ]
      : []),
  ];
}

export function savedFilterBrowser(h: H, model: PickerModel) {
  const selected = model.selected;
  const searching =
    model.pickerMode === "Quick"
      ? AsyncResult.isWaiting(model.shortcuts)
      : AsyncResult.isWaiting(model.results);
  const rows = visibleSavedFilters(
    model,
    Option.getOrUndefined(AsyncResult.value(model.results))?.items ?? [],
  );
  const allTrips = model.pickerMode !== "Search";
  const first = rows[0];
  const firstId = first && resultId(first.id);
  const firstPreviousId = allTrips ? allTripsId : searchId;
  const renderedRows = rows.map((savedFilter, index) =>
    filterRow(h, model, {
      savedFilter,
      selected: selected?.id === savedFilter.id,
      previousId: index ? resultId(rows[index - 1]!.id) : firstPreviousId,
      next: rows[index + 1],
    }),
  );
  return filterPicker(h, {
    open: model.pickerOpen,
    onOpenChange: (open) => M.SetPickerOpen({ open }),
    label: "Saved filters",
    triggerLabel:
      selected?.title ?? (model.customFilters ? "Custom filters" : "All trips"),
    children: (focus) => [
      h.div.class("filter-picker-header").children(
        h.h2.children("Saved filters"),
        button(h, {
          label: icon(h, "x"),
          onClick: M.SetPickerOpen({ open: false }),
          size: "icon",
          variant: "ghost",
        }).attr("aria-label", "Close saved filters"),
      ),
      h.div.class("filter-picker-search").children(
        h.div.class("filter-picker-search-input").children(
          icon(h, "search"),
          focus(h.input)
            .id(searchId)
            .class("wb-input")
            .attrs({
              type: "search",
              placeholder: "Search by name, creator, date, or ZIP…",
              "aria-label": "Search all saved filters",
              "aria-busy": searching ? "true" : "false",
              maxlength: "200",
              autocomplete: "off",
            })
            .value(model.query)
            .on("input", ({ value }) => M.SavedFilterSearchChanged({ value }))
            .on(
              "keydown",
              ({ key }) => {
                const id = allTrips ? allTripsId : firstId;
                if (key === "ArrowDown" && id)
                  return M.MovedSavedFilterPickerFocus({
                    id,
                  });
                if (key === "Enter" && !allTrips && first)
                  return M.ApplySavedFilter({ savedFilter: first });
                return undefined;
              },
              { preventDefault: true },
            ),
        ),
      ),
      h.div.class("filter-picker-list").children(
        ...(allTrips
          ? [
              filterOption(h, {
                title: "All trips",
                accessibleLabel: "Show all trips",
                summary: h.span
                  .class("wb-muted text-xs")
                  .children("No filters applied"),
                selected: !model.customFilters && !selected,
                onSelect: M.ClearSavedFilter(),
                id: allTripsId,
                onArrow: (key) =>
                  key === "ArrowUp"
                    ? M.MovedSavedFilterPickerFocus({ id: searchId })
                    : key === "ArrowDown" && firstId
                      ? M.MovedSavedFilterPickerFocus({ id: firstId })
                      : undefined,
              }),
            ]
          : []),
        ...(model.pickerMode === "Quick"
          ? quickFilters(h, model, renderedRows)
          : matchingFilters(h, model, renderedRows)),
        ...(model.mutationError ? [alert(h, model.mutationError)] : []),
      ),
      ...(model.canSave
        ? []
        : [
            h.p
              .class("filter-picker-note wb-muted text-xs")
              .children("Apply your changes before saving filters."),
          ]),
      h.div.class("filter-picker-footer").children(
        button(h, {
          label:
            model.pickerMode === "Quick"
              ? "Browse all filters"
              : "Pinned and recent",
          onClick:
            model.pickerMode === "Quick"
              ? M.BrowseSavedFilters()
              : M.ShowSavedFilterShortcuts(),
          size: "small",
          variant: "ghost",
        }),
        button(h, {
          label: "Save current filters",
          onClick: M.NewSavedFilter(),
          disabled: !model.canSave,
          busy: model.mutationBusy,
          size: "small",
        }),
      ),
    ],
  });
}
