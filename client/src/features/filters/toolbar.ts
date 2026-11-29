import { DialogTrigger } from "@effect/ui-kit";
import { Component, Subscription } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { filterPanel } from "@dsiem/workbench-ui/filters";
import { DatasetMetadata } from "@dsiem/taxi-contracts/dataset";

import { Layer, Option, Result, Schema, Stream } from "effect";
import {
  scopeSearch,
  appliedFilters,
  AppRoute,
  goTo,
  restoreScope,
} from "../../app/route";
import { filterSummary } from "../../domain/filter-summary";

import { icon } from "../../ui/icons";
import { button } from "../../ui/primitives";
import { searchId } from "../saved-views/picker";
import { AsyncResult } from "effect/reactivity";
import {
  FocusSavedView,
  LoadSavedViewShortcuts,
} from "../saved-views/commands";
import { deleteDialogView, editorView } from "../saved-views/dialogs-view";
import { Message as Saved } from "../saved-views/messages";
import * as SavedViews from "../saved-views/model";
import { updateSavedViews } from "../saved-views/update";
import { savedViewsView } from "../saved-views/view";
import { search, writes } from "../saved-views/workflow";
import { dateBounds } from "./dates";
import { Message as Edit } from "./messages";
import * as Draft from "./model";
import { validateDraft } from "./update";
import { filterFields } from "./view";

import {
  ToolbarMessage,
  ChangedScope,
  FindingsChanged,
} from "./toolbar-message";
export const FilterToolbar = Html.component({
  name: "FilterToolbar",
  props: Schema.Struct({
    route: AppRoute,
    metadata: Schema.NullOr(DatasetMetadata),
  }),
  model: Schema.Struct({
    focusAfterPage: Schema.Boolean,
    draft: Draft.Model,
    saved: SavedViews.Model,
  }),
  message: ToolbarMessage,
  queries: {
    findings: {
      query: search.query,
      onChange: () => FindingsChanged.make({}),
      args: ({ model }) =>
        model.saved.browser.pickerOpen &&
        model.saved.browser.pickerMode !== "Quick"
          ? { q: model.saved.browser.query.trim() }
          : undefined,
      debounce: "180 millis",
      dropPrevious: true,
    },
  },
  restore: ({ draft, saved }) => ({
    focusAfterPage: false,
    draft,
    saved: { ...SavedViews.init(), selection: saved.selection },
  }),
})
  .make({
    init: ({ props }) => ({
      focusAfterPage: false,
      draft: Draft.init(scopeSearch(props.route)),
      saved: SavedViews.init(),
    }),
    update: ($, message) => {
      const { route, metadata } = $.props;
      const filters = Option.getOrNull(appliedFilters(route));
      if (message._tag === "ChangedScope")
        return $.evolve({ draft: Draft.init(scopeSearch(route)) });
      switch (message._tag) {
        case "LoadMoreViews":
          return $.evolve({ focusAfterPage: true }).loadMore("findings");
        case "LeftLoadMore":
          return $.evolve({ focusAfterPage: false });
        case "FindingsChanged": {
          if (!$.model.focusAfterPage) return $.model;
          const result = Option.getOrUndefined(
            AsyncResult.value($.queries.findings),
          );
          if (result?.more._tag === "Loading") return $.model;
          const settled = $.evolve({ focusAfterPage: false });
          return result?.more._tag === "End" && $.model.saved.browser.pickerOpen
            ? settled.run(FocusSavedView.make({ id: searchId }))
            : settled;
        }
        case "RefreshViewList":
          return $.run(search.refresh.make());
        case "FilterChanged":
          return $.evolve({
            draft: {
              error: "",
              filterDraft: {
                ...$.model.draft.filterDraft,
                [message.field]: message.value,
              },
            },
          });
        case "ResetFilters":
          return $.evolve({ draft: Draft.init() }).run(
            goTo(restoreScope(route, {}, true)),
          );
        case "ApplyFilters": {
          const result = validateDraft($.model.draft.filterDraft, metadata);
          return Result.isFailure(result)
            ? $.evolve({ draft: { ...$.model.draft, error: result.failure } })
            : $.evolve({ draft: Draft.init(result.success) }).run(
                goTo(restoreScope(route, result.success, true)),
              );
        }
      }
      const next = updateSavedViews($.model.saved, message, {
        filters: filters ?? {},
      });
      const step = $.evolve({ saved: next.model }).run(
        ...(next.commands ?? []),
      );
      return next.outMessage
        ? step
            .evolve({ draft: Draft.init(next.outMessage.filters) })
            .run(goTo(restoreScope(route, next.outMessage.filters, false)))
        : step;
    },
    subscriptions: ({ props }) => [
      Subscription.make("scope", AppRoute.print(props.route), () =>
        Stream.succeed(ChangedScope.make({})),
      ),
    ],
    view: (h, { draft, saved }) => {
      const { route, metadata } = h.props;
      const filters = Option.getOrNull(appliedFilters(route));
      const dirty =
        !filters ||
        !Draft.sameDraft(draft.filterDraft, Draft.init(filters).filterDraft);
      const canSave = !!filters && !dirty;
      return h.div.class("contents").children(
        filterPanel(h, {
          label: "Filters",
          fields: filterFields(h, {
            draft: draft.filterDraft,
            datePickers: dateBounds(draft, metadata),
            onChange: (field, value) => Edit.FilterChanged({ field, value }),
          }),
          toolbar: [
            h.div.class("filter-view").children(
              h.span.class("filter-view-label").children("View"),
              savedViewsView(h, saved, {
                filters: filters ?? {},
                canSave,
                results: h.queries.findings,
              }),
            ),
            DialogTrigger(h, {
              element: button(h, {
                onClick: Saved.NewSavedView(),
                label: h.span
                  .class("inline-flex items-center gap-2")
                  .children(icon(h, "plus"), "Save view"),
                disabled: !canSave,
                busy:
                  saved.writes.panel._tag === "Preparing" ||
                  saved.writes.panel._tag === "Pinning",
              }).attr(
                "title",
                dirty
                  ? "Apply your changes before saving a view"
                  : "Save the applied filters",
              ),
              props: {
                popupId: "saved-view-dialog",
                open:
                  !saved.browser.pickerOpen &&
                  saved.writes.panel._tag === "Editor",
              },
            }),
          ],
          onApply: Edit.ApplyFilters(),
          ...(dirty || Object.keys(route.search).some((k) => k !== "sort")
            ? { onReset: Edit.ResetFilters() }
            : {}),
          hasChanges: dirty,
          ...(filters ? { appliedSummary: filterSummary(h, filters) } : {}),
          error: draft.error,
          notice: saved.notice,
        }),
        editorView(h, saved),
        deleteDialogView(h, saved),
      );
    },
  })
  .pipe(
    Component.provide(
      Layer.mergeAll(LoadSavedViewShortcuts.layer, search.layer, writes.layer),
    ),
  );
