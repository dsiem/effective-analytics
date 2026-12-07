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
        notice = "Finding saved.";
        break;
      case "Pinned":
        notice = outMessage.pinned ? "Finding pinned." : "Finding unpinned.";
        break;
      case "Deleted":
        notice = "Finding deleted.";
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
      .class("wb-findings")
      .attr("aria-label", "Saved findings")
      .children(
        h.div.class("wb-findings-toolbar").children(
          h.label.children(
            "Search findings",
            h.input
              .attr("type", "search")
              .attr("placeholder", "Search findings or creators")
              .attr("maxlength", "200")
              .value(model.query)
              .on("input", ({ value }) => M.Search({ value })),
          ),
          action("New finding", M.New(), disabled),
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
                .class("wb-finding-editor")
                .on("submit", M.Save(), { preventDefault: true })
                .children(
                  h.h2.children(
                    editing.draft.version === null
                      ? "New finding"
                      : "Edit finding",
                  ),
                  h.p.children(options.describe(editing.draft.filters)),
                  ...fields(h, {
                    id: h.id("finding"),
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
                                "Keep draft as a new finding",
                                M.Copy(),
                                editing.saving,
                              ),
                            ]
                          : []),
                      ]
                    : []),
                  h.div.class("wb-findings-actions").children(
                    h.button
                      .attr("type", "submit")
                      .disabled(editing.saving || !editing.draft.title.trim())
                      .children(editing.saving ? "Saving…" : "Save finding"),
                    action("Cancel", M.Cancel(), editing.saving),
                  ),
                ),
            ]
          : []),
        ...(deleting
          ? [
              h.div
                .class("wb-finding-editor")
                .children(
                  h.h2.children(`Delete “${deleting.row.title}”?`),
                  ...(deleting.error
                    ? [h.p.attr("role", "alert").children(deleting.error)]
                    : []),
                  h.div
                    .class("wb-findings-actions")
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
                "Reload findings",
                page?.more._tag === "Failed" ? M.More() : M.Refresh(),
              ),
            ]
          : []),
        ...(loading
          ? [h.p.attr("role", "status").children("Loading findings…")]
          : []),
        ...(!loading && !listError && rows.length === 0
          ? [h.p.children("No findings match this view.")]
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
                  .class("wb-findings-actions")
                  .children(
                    action("Save a copy", M.CopyView({ row }), disabled),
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
          ? [action("Load more findings", M.More(), loading)]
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
