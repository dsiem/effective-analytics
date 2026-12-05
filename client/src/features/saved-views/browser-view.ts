import type { Notice } from "../../lib/request-state";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { SavedView } from "@dsiem/taxi-contracts/saved-views";
import { filterSummary } from "../../domain/filter-summary";
import { dateLabel } from "../../lib/format";
import { icon } from "../../ui/icons";
import { alert, button, type Child, error, loading } from "../../ui/primitives";
import { viewOption, viewPicker } from "../../ui/view-picker";
import type { Model } from "./browser-model";
import {
  resultId,
  searchId,
  shortcutGroups,
  visibleSavedViews,
} from "./picker";
import type { Html } from "effect/ui/html";
type H = Html.H<import("../filters/toolbar-message").ToolbarMessage>;
import { Message as M } from "./messages";
import { savedViewWrite } from "./messages";
import { type SavedViewResults, writes } from "./workflow";

import {
  LeftLoadMore,
  LoadMoreViews,
  RefreshViewList,
} from "../filters/toolbar-message";

type PickerModel = Model & {
  readonly results: SavedViewResults;
  readonly selected: Pick<SavedView, "id" | "title"> | null;
  readonly customFilters: boolean;
  readonly canSave: boolean;
  readonly mutationBusy: boolean;
  readonly mutationError: Notice;
};

function viewRow(
  h: H,
  model: PickerModel,
  options: {
    readonly savedView: SavedView;
    readonly selected: boolean;
    readonly previous: SavedView | undefined;
    readonly next: SavedView | undefined;
  },
) {
  const { savedView } = options;
  return h.div.key(savedView.id).children(
    viewOption(h, {
      title: savedView.title,
      accessibleLabel: `Open saved view for ${savedView.title}`,
      summary: filterSummary(h, savedView.filters),
      description: savedView.body,
      selected: options.selected,
      pinned: savedView.pinned,
      onSelect: M.RestoreView({ savedView }),
      id: resultId(savedView.id),
      detail: `${dateLabel(savedView.filters)}. Pickup ZIP ${savedView.filters.zip ?? "all areas"}. ${savedView.body}`,
      onArrow: (key) => {
        if (key === "ArrowUp")
          return M.MovedSavedViewPickerFocus({
            id: options.previous ? resultId(options.previous.id) : searchId,
          });
        if (key === "ArrowDown" && options.next)
          return M.MovedSavedViewPickerFocus({ id: resultId(options.next.id) });
        return undefined;
      },
      actions: [
        button(h, {
          label: icon(h, savedView.pinned ? "pin" : "pin-off"),
          onClick: savedViewWrite(writes.Message.Pin({ row: savedView })),
          busy: model.mutationBusy,
          size: "icon",
          variant: "ghost",
        }).attr(
          "aria-label",
          `${savedView.pinned ? "Unpin" : "Pin"} ${savedView.title}`,
        ),
        button(h, {
          label: icon(h, "pencil"),
          onClick: savedViewWrite(writes.Message.Edit({ row: savedView })),
          busy: model.mutationBusy,
          size: "icon",
          variant: "ghost",
        }).attr("aria-label", `Edit ${savedView.title}`),
        button(h, {
          label: icon(h, "trash-2"),
          onClick: savedViewWrite(writes.Message.Delete({ row: savedView })),
          busy: model.mutationBusy,
          size: "icon",
          variant: "ghost",
        }).attr("aria-label", `Delete ${savedView.title}`),
      ],
    }),
  );
}

function quickViews(
  h: H,
  model: PickerModel,
  renderedRows: Child<import("../filters/toolbar-message").ToolbarMessage>[],
): Child<import("../filters/toolbar-message").ToolbarMessage>[] {
  if (AsyncResult.isWaiting(model.shortcuts))
    return [loading(h, "Loading pinned and recent views…")];
  const loadError = Option.getOrUndefined(AsyncResult.error(model.shortcuts));
  if (loadError) return [error(h, loadError, M.LoadSavedViewShortcuts())];
  const groups = shortcutGroups(model);
  let offset = 0;
  return groups.length
    ? groups.map((group) => {
        const start = offset;
        offset += group.rows.length;
        return h.div
          .key(group.title)
          .children(
            h.h3.class("view-picker-count").children(group.title),
            ...renderedRows.slice(start, offset),
          );
      })
    : [
        h.div
          .class("view-picker-empty")
          .children(
            h.h3.children("No saved views"),
            h.p
              .class("wb-muted text-sm mt-2")
              .children("Save a set of filters to return to it later."),
          ),
      ];
}

function matchingViews(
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
  if (busy && !data) return [loading(h, "Searching saved views…")];
  if (problem && !data) return [error(h, problem, RefreshViewList.make({}))];
  const rows = data?.items ?? [];
  return [
    h.p
      .class("view-picker-count")
      .attr("aria-live", "polite")
      .attr("role", "status")
      .children(
        `${rows.length} ${model.pickerMode === "Search" ? "matching " : "saved "}${rows.length === 1 ? "view" : "views"} shown${hasMore ? " · more available" : ""}`,
      ),
    ...renderedRows,
    ...(!busy && !problem && !rows.length
      ? [
          h.div.class("view-picker-empty").children(
            h.h3.children("No matching views"),
            h.p
              .class("wb-muted text-sm mt-2")
              .children(
                "Try a shorter name, a finding, a date, or a pickup ZIP.",
              ),
            button(h, {
              label: "Clear search",
              onClick: M.ShowSavedViewShortcuts(),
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
              ? "Loading views…"
              : problem
                ? "Retry loading views"
                : "Load more views",
            onClick: hasMore
              ? LoadMoreViews.make({})
              : RefreshViewList.make({}),
            busy,
            className: "w-full mt-2",
          })
            .key("load-saved-views")
            .on("blur", LeftLoadMore.make({})),
        ]
      : []),
  ];
}

export function savedViewBrowser(h: H, model: PickerModel) {
  const selected = model.selected;
  const searching =
    model.pickerMode === "Quick"
      ? AsyncResult.isWaiting(model.shortcuts)
      : AsyncResult.isWaiting(model.results);
  const rows = visibleSavedViews(
    model,
    Option.getOrUndefined(AsyncResult.value(model.results))?.items ?? [],
  );
  const renderedRows = rows.map((savedView, index) =>
    viewRow(h, model, {
      savedView,
      selected: selected?.id === savedView.id,
      previous: rows[index - 1],
      next: rows[index + 1],
    }),
  );
  return viewPicker(h, {
    open: model.pickerOpen,
    onOpenChange: (open) => M.SetPickerOpen({ open }),
    label: "Saved views",
    triggerLabel:
      selected?.title ?? (model.customFilters ? "Custom view" : "All trips"),
    children: (focus) => [
      h.div.class("view-picker-header").children(
        h.div.children(
          h.h2.children("Saved views"),
          h.p
            .class("wb-muted text-xs mt-1")
            .children("Find a view and apply its filters here."),
        ),
        button(h, {
          label: icon(h, "x"),
          onClick: M.SetPickerOpen({ open: false }),
          size: "icon",
          variant: "ghost",
        }).attr("aria-label", "Close saved views"),
      ),
      h.div.class("view-picker-search").children(
        h.div.class("view-picker-search-input").children(
          icon(h, "search"),
          focus(h.input)
            .id(searchId)
            .class("wb-input")
            .attrs({
              type: "search",
              placeholder: "Search name, finding, date, or ZIP…",
              "aria-label": "Search all saved views",
              "aria-busy": searching ? "true" : "false",
              maxlength: "200",
              autocomplete: "off",
              "aria-describedby": "saved-view-search-help",
            })
            .value(model.query)
            .on("input", ({ value }) => M.SavedViewSearchChanged({ value }))
            .on(
              "keydown",
              ({ key }) => {
                const first = rows[0];
                if (!first) return undefined;
                if (key === "ArrowDown")
                  return M.MovedSavedViewPickerFocus({
                    id: resultId(first.id),
                  });
                if (key === "Enter") return M.RestoreView({ savedView: first });
                return undefined;
              },
              { preventDefault: true },
            ),
        ),
        h.p
          .id("saved-view-search-help")
          .class("wb-muted text-xs mt-2")
          .children("Search all saved views. ↓ to choose, Enter to apply."),
      ),
      h.div.class("view-picker-list").children(
        ...(model.pickerMode !== "Search"
          ? [
              viewOption(h, {
                title: "All trips",
                accessibleLabel: "Show all trips",
                summary: h.span
                  .class("wb-muted text-xs")
                  .children("No filters applied"),
                selected: !model.customFilters && !selected,
                onSelect: M.ClearView(),
              }),
            ]
          : []),
        ...(model.pickerMode === "Quick"
          ? quickViews(h, model, renderedRows)
          : matchingViews(h, model, renderedRows)),
        ...(model.mutationError ? [alert(h, model.mutationError)] : []),
      ),
      h.div.class("view-picker-browse").children(
        button(h, {
          label:
            model.pickerMode === "Quick"
              ? "Browse all views"
              : "Pinned and recent views",
          onClick:
            model.pickerMode === "Quick"
              ? M.BrowseSavedViews()
              : M.ShowSavedViewShortcuts(),
          size: "small",
          variant: "ghost",
        }),
        h.span.class("wb-muted text-xs").children("Esc to close"),
      ),
      h.div.class("view-picker-footer").children(
        h.p
          .class("wb-muted text-xs")
          .children(
            model.canSave
              ? "Saved views are shared with your team."
              : "Apply your changes before saving a view.",
          ),
        button(h, {
          label: "Save this view",
          onClick: M.NewSavedView(),
          disabled: !model.canSave,
          busy: model.mutationBusy,
          size: "small",
        }),
      ),
    ],
  });
}
