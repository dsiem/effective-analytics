import { Layer, Effect, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import type { H as HtmlBuilder } from "../primitives.js";
import { byline, fields } from "./fields.js";
import { makeSearch } from "./search.js";
import { makeWrites } from "./writes.js";

import type { Operations } from "./client.js";

export function makePanel<F, R, const Name extends string>(
  options: Operations<F, string, R> & {
    readonly name: Name;
    readonly filters: Schema.Codec<F>;
    readonly newFilters: Effect.Effect<F, string, R>;
    readonly href: (filters: F) => string;
    readonly describe: (filters: F) => string;
  },
) {
  const search = makeSearch({
    ...options,
    error: Schema.String,
  });
  const writes = makeWrites({
    ...options,
    error: Schema.String,
    newDraft: { input: Schema.Null, filters: () => options.newFilters },
  });
  const Model = Schema.Struct({
    query: Schema.String,
    writes: writes.Model,
    notice: Schema.String,
  });
  const M = UiSchema.TaggedEnum({
    Search: { value: Schema.String },
    More: {},
    Refresh: {},
    ...writes.messageFields,
    New: {},
  });
  type Model = typeof Model.Type;
  type Message = typeof M.Type;
  type List = AsyncResult.AsyncResult<
    Component.InfiniteData<typeof search.query>,
    string
  >;
  const updateWrites = (
    model: Model,
    message: Exclude<Message, { _tag: "Search" | "More" | "Refresh" }>,
  ) => {
    const {
      model: next,
      commands,
      outMessage,
    } = writes.update(
      model.writes,
      message._tag === "New" ? writes.Message.New({ input: null }) : message,
    );
    let notice = model.notice;
    switch (outMessage?._tag) {
      case "Saved":
        notice = "Filters saved.";
        break;
      case "Pinned":
        notice = outMessage.pinned ? "Filters pinned." : "Filters unpinned.";
        break;
      case "Deleted":
        notice = "Filters deleted.";
        break;
      case "WriteFailed":
        notice = "";
        break;
      case undefined:
        if (next.panel._tag !== "Browse") notice = "";
        break;
    }
    return {
      model: { ...model, writes: next, notice },
      commands: [
        ...(commands ?? []),
        ...(outMessage ? [search.refresh.make()] : []),
      ],
    };
  };
  const view = (model: Model, h: HtmlBuilder<Message>, list: List) => {
    const panel = model.writes.panel;
    const editing = panel._tag === "Editor" ? panel.editor : null;
    const deleting = panel._tag === "Delete" ? panel : null;
    const disabled = panel._tag !== "Browse";
    const page = Option.getOrUndefined(AsyncResult.value(list));
    const listError =
      page?.more._tag === "Failed"
        ? page.more.error
        : Option.getOrUndefined(AsyncResult.error(list));
    const loading =
      AsyncResult.isWaiting(list) || page?.more._tag === "Loading";
    const rows = page?.items ?? [];
    const browseError = panel._tag === "Browse" ? panel.error : null;
    const action = (label: string, message: Message, unavailable = false) =>
      h.button
        .attr("type", "button")
        .disabled(unavailable)
        .on("click", message)
        .children(label);
    return h.section
      .class("wb-saved-filters")
      .attr("aria-label", "Saved filters")
      .children(
        h.div.class("wb-saved-filters-toolbar").children(
          h.label.children(
            "Search saved filters",
            h.input
              .attr("type", "search")
              .attr("placeholder", "Search saved filters or creators")
              .attr("maxlength", "200")
              .value(model.query)
              .on("input", ({ value }) => M.Search({ value })),
          ),
          action("Save current filters", M.New(), disabled),
        ),
        ...(model.notice
          ? [h.p.attr("role", "status").children(model.notice)]
          : []),
        ...(browseError
          ? [h.p.attr("role", "alert").children(browseError)]
          : []),
        ...(editing
          ? [
              h.form
                .class("wb-saved-filter-editor")
                .on("submit", M.Save(), { preventDefault: true })
                .children(
                  h.h2.children(
                    editing.draft.version === null
                      ? "Name these filters"
                      : "Edit saved filters",
                  ),
                  h.p.children(options.describe(editing.draft.filters)),
                  ...fields(h, {
                    id: h.id("saved-filter"),
                    title: editing.draft.title,
                    body: editing.draft.body,
                    readOnly: editing.saving,
                    visibility: editing.draft.visibility,
                    onVisibility: (visibility) =>
                      M.SetVisibility({ visibility }),
                    onChange: (field, value) => M.Change({ field, value }),
                  }),
                  ...(editing.error
                    ? [
                        h.p.attr("role", "alert").children(editing.error),
                        ...(editing.draft.version !== null
                          ? [
                              action(
                                "Keep draft as a new filter",
                                M.Copy(),
                                editing.saving,
                              ),
                            ]
                          : []),
                      ]
                    : []),
                  h.div.class("wb-saved-filters-actions").children(
                    h.button
                      .attr("type", "submit")
                      .disabled(editing.saving || !editing.draft.title.trim())
                      .children(editing.saving ? "Saving…" : "Save filters"),
                    action("Cancel", M.Cancel(), editing.saving),
                  ),
                ),
            ]
          : []),
        ...(deleting
          ? [
              h.div
                .class("wb-saved-filter-editor")
                .children(
                  h.h2.children(`Delete “${deleting.row.title}”?`),
                  ...(deleting.error
                    ? [h.p.attr("role", "alert").children(deleting.error)]
                    : []),
                  h.div
                    .class("wb-saved-filters-actions")
                    .children(
                      action("Confirm delete", M.Confirm(), deleting.busy),
                      action("Cancel", M.Cancel(), deleting.busy),
                    ),
                ),
            ]
          : []),
        ...(listError
          ? [
              h.p.attr("role", "alert").children(listError),
              action(
                "Reload saved filters",
                page?.more._tag === "Failed" ? M.More() : M.Refresh(),
              ),
            ]
          : []),
        ...(loading
          ? [h.p.attr("role", "status").children("Loading saved filters…")]
          : []),
        ...(!loading && !listError && rows.length === 0
          ? [h.p.children("No saved filters found.")]
          : []),
        h.ul.children(
          rows.map((row) =>
            h.li
              .key(row.id)
              .children(
                h.a.attr("href", options.href(row.filters)).children(row.title),
                ...(row.pinned ? [h.span.children("Pinned")] : []),
                byline(h, row),
                h.p.children(options.describe(row.filters)),
                ...(row.body ? [h.p.children(row.body)] : []),
                h.div
                  .class("wb-saved-filters-actions")
                  .children(
                    action("Save a copy", M.CopyFilter({ row }), disabled),
                    ...(row.is_owner
                      ? [
                          action(
                            `Edit ${row.title}`,
                            M.Edit({ row }),
                            disabled,
                          ),
                          action(
                            `${row.pinned ? "Unpin" : "Pin"} ${row.title}`,
                            M.Pin({ row }),
                            disabled,
                          ),
                          action(
                            `Delete ${row.title}`,
                            M.Delete({ row }),
                            disabled,
                          ),
                        ]
                      : []),
                  ),
              ),
          ),
        ),
        ...(page?.more._tag === "Available" || page?.more._tag === "Loading"
          ? [action("Load more filters", M.More(), loading)]
          : []),
      );
  };
  return Html.component({
    name: options.name,
    restore: false,
    model: Model,
    message: M,
    queries: {
      results: {
        query: search.query,
        debounce: "180 millis",
        dropPrevious: true,
        args: ({ model }) => ({ q: model.query.trim() }),
      },
    },
  })
    .make({
      init: () => ({ query: "", writes: writes.init(), notice: "" }),
      update: ($, message) => {
        switch (message._tag) {
          case "More":
            return $.loadMore("results");
          case "Refresh":
            return $.run(search.refresh.make());
          case "Search":
            return $.evolve({ query: message.value.slice(0, 200) });
        }
        const next = updateWrites($.model, message);
        return $.set(next.model).run(...next.commands);
      },
      view: (h, model) => view(model, h, h.queries.results),
    })
    .pipe(Component.provide(Layer.merge(search.layer, writes.layer)));
}
