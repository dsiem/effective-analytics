import { DialogTrigger } from "effect/ui/kit";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { filterPanel } from "@effective-analytics/workbench-ui/filters";
import { DatasetMetadata } from "@effective-analytics/taxi-contracts/dataset";

import { Option, Result, Schema } from "effect";
import {
  scopeSearch,
  appliedFilters,
  AppRoute,
  goTo,
  restoreScope,
} from "../../app/route";
import { filterSummary } from "../../domain/filter-summary";

import { icon } from "@effective-analytics/ui-controls";
import { button } from "../../ui/primitives";
import { searchId } from "../saved-filters/picker";
import { AsyncResult } from "effect/reactivity";
import { FocusSavedFilter } from "../saved-filters/commands";
import { deleteDialogView, editorView } from "../saved-filters/dialogs-view";
import { Message as Saved } from "../saved-filters/messages";
import * as SavedFilters from "../saved-filters/model";
import { savedFiltersControl } from "../saved-filters/view";
import { search } from "../saved-filters/workflow";
import { dateBounds } from "./dates";
import { Message as Edit } from "./messages";
import * as Draft from "./model";
import { validateDraft } from "./update";
import { filterFields } from "./view";

import { ToolbarMessage, SavedFiltersChanged } from "./toolbar-message";
const EditSession = Schema.Struct({ visit: Schema.Int, draft: Draft.Model });
const currentDraft = (
  edit: typeof EditSession.Type | null,
  { route, visit }: { route: AppRoute; visit: number },
) => (edit?.visit === visit ? edit.draft : Draft.init(scopeSearch(route)));

function savedFilterHint(page: AppRoute["_tag"]) {
  const summary = "Only the pickup dates and ZIP are saved.";
  if (page === "Trips")
    return `${summary} Copy the page link to keep table filters and sorting.`;
  if (page === "Patterns")
    return `${summary} Copy the page link to keep the chart selection.`;
  return summary;
}

export const FilterToolbar = Html.component({
  name: "FilterToolbar",
  props: Schema.Struct({
    route: AppRoute,
    visit: Schema.Int,
    metadata: Schema.NullOr(DatasetMetadata),
    saved: SavedFilters.Model,
  }),
  model: Schema.Struct({
    focusAfterPage: Schema.Boolean,
    edit: Schema.NullOr(EditSession),
  }),
  message: ToolbarMessage,
  events: Saved,
  queries: {
    savedFilters: {
      query: search.query,
      onChange: () => SavedFiltersChanged.make({}),
      args: ({ props }) =>
        props.saved.browser.pickerOpen &&
        props.saved.browser.pickerMode !== "Quick"
          ? { q: props.saved.browser.query.trim() }
          : undefined,
      debounce: "180 millis",
      dropPrevious: true,
    },
  },
  restore: false,
})
  .make({
    init: () => ({ focusAfterPage: false, edit: null }),
    update: ($, message) => {
      const { route, visit, metadata } = $.props;
      switch (message._tag) {
        case "LoadMoreFilters":
          return $.evolve({ focusAfterPage: true }).loadMore("savedFilters");
        case "LeftLoadMore":
          return $.evolve({ focusAfterPage: false });
        case "SavedFiltersChanged": {
          if (!$.model.focusAfterPage) return $.model;
          const result = Option.getOrUndefined(
            AsyncResult.value($.queries.savedFilters),
          );
          if (result?.more._tag === "Loading") return $.model;
          const settled = $.evolve({ focusAfterPage: false });
          return result?.more._tag === "End" && $.props.saved.browser.pickerOpen
            ? settled.run(FocusSavedFilter.make({ id: searchId }))
            : settled;
        }
        case "RefreshSavedFilters":
          return $.run(search.refresh.make());
        case "ZipChanged":
        case "DatesChanged": {
          const draft = currentDraft($.model.edit, $.props);
          const update =
            message._tag === "ZipChanged"
              ? { zip: message.zip }
              : message.update;
          return $.evolve({
            edit: {
              visit,
              draft: {
                submitted: draft.submitted,
                filterDraft: {
                  ...draft.filterDraft,
                  ...update,
                },
              },
            },
          });
        }
        case "ResetFilters":
          return $.evolve({ edit: null }).run(
            goTo(restoreScope(route, {}, true)),
          );
        case "ApplyFilters": {
          const draft = currentDraft($.model.edit, $.props);
          const result = validateDraft(draft.filterDraft, metadata);
          return Result.isFailure(result)
            ? $.evolve({
                edit: { visit, draft: { ...draft, submitted: true } },
              })
            : $.evolve({ edit: null }).run(
                goTo(restoreScope(route, result.success, true)),
              );
        }
      }
      const step = $.emit(message);
      if (
        message._tag === "ApplySavedFilter" ||
        message._tag === "ClearSavedFilter"
      ) {
        const filters =
          message._tag === "ApplySavedFilter"
            ? message.savedFilter.filters
            : {};
        return step
          .evolve({ edit: null })
          .run(goTo(restoreScope(route, filters, false)));
      }
      return step;
    },
    view: (h, { edit }) => {
      const draft = currentDraft(edit, h.props);
      const { route, metadata, saved } = h.props;
      const filters = Option.getOrNull(appliedFilters(route));
      const dirty =
        !filters ||
        !Draft.sameDraft(draft.filterDraft, Draft.init(filters).filterDraft);
      const canSave = !!filters && !dirty;
      const saveHint = savedFilterHint(route._tag);
      const errors =
        draft.submitted || !filters
          ? Option.getOrNull(
              Result.getFailure(validateDraft(draft.filterDraft, metadata)),
            )
          : null;
      return h.div.class("contents").children(
        filterPanel(h, {
          label: "Filters",
          fields: filterFields(h, {
            draft: draft.filterDraft,
            errors,
            bounds: dateBounds(metadata),
            onDateChange: (update) => Edit.DatesChanged({ update }),
            onZipChange: (zip) => Edit.ZipChanged({ zip }),
          }),
          toolbar: [
            h.div.class("saved-filter-control").children(
              h.span
                .class("saved-filter-control-label")
                .children("Saved filters"),
              savedFiltersControl(h, saved, {
                filters: filters ?? {},
                canSave,
                results: h.queries.savedFilters,
              }),
            ),
            DialogTrigger(h, {
              element: button(h, {
                className: "save-filters",
                onClick: Saved.NewSavedFilter(),
                label: h.span
                  .class("inline-flex items-center gap-2")
                  .children(icon(h, "plus"), "Save filters"),
                disabled: !canSave,
                busy:
                  saved.writes.panel._tag === "Preparing" ||
                  saved.writes.panel._tag === "Pinning",
              }).attr(
                "title",
                dirty ? "Apply your changes before saving filters" : saveHint,
              ),
              props: {
                popupId: "saved-filter-dialog",
                open:
                  !saved.browser.pickerOpen &&
                  saved.writes.panel._tag === "Editor",
              },
            }),
          ],
          onApply: Edit.ApplyFilters(),
          ...(dirty || Object.keys(scopeSearch(route)).length
            ? { onReset: Edit.ResetFilters() }
            : {}),
          hasChanges: dirty,
          ...(filters ? { appliedSummary: filterSummary(h, filters) } : {}),
          ...(draft.submitted && errors ? { error: errors.summary } : {}),
          notice: saved.notice,
        }),
        editorView(h, saved, saveHint),
        deleteDialogView(h, saved),
      );
    },
  })
  .pipe(Component.provide(search.layer));
