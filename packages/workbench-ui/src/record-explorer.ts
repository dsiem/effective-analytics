import { Html } from "@effect/ui/html";
import { Component } from "@effect/ui";
import type { WorkflowCommand } from "./workflow-command.js";
import { Effect, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { Transition as Change } from "./transition.js";
import { UiSchema } from "@effect/ui";
import { type Child, type H, card, panelHeader } from "./primitives.js";
import { recordGrid } from "./record-grid.js";
import { recordInspector } from "./record-inspector.js";
import { recordList } from "./record-list.js";
import type { TableColumn } from "./report.js";
export { recordList, type RecordPage } from "./record-list.js";
export { recordInspector } from "./record-inspector.js";
export { recordGrid } from "./record-grid.js";

const Note = Schema.Struct({
  id: Schema.String,
  body: Schema.String,
  author: Schema.NullOr(Schema.Struct({ name: Schema.String })),
  created_at: Schema.String,
});
export function commentList<M>(
  h: H<M>,
  rows: readonly (typeof Note.Type)[],
  anonymous = "Workspace viewer",
) {
  return h.ol
    .attr("aria-label", "Record comments")
    .class("space-y-3")
    .children(
      rows.map((comment) =>
        h.li
          .key(comment.id)
          .class("rounded-lg border p-3")
          .children(
            h.div
              .class("flex flex-wrap justify-between gap-1 text-xs mb-2")
              .children(
                h.span
                  .class("font-medium")
                  .children(comment.author?.name ?? anonymous),
                h.time
                  .attr("datetime", comment.created_at)
                  .class("muted")
                  .children(new Date(comment.created_at).toLocaleString()),
              ),
            h.p
              .class("whitespace-pre-wrap break-words text-sm leading-5")
              .children(comment.body),
          ),
      ),
    );
}
const Notes = Schema.Struct({
  rows: Schema.Array(Note),
  nextCursor: Schema.NullOr(Schema.String),
});
type Result<A> = Effect.Effect<A, string>;
type CommentSource<Row> = {
  readonly list: (row: Row, cursor: string | null) => Result<typeof Notes.Type>;
  readonly post: (
    row: Row,
    id: string,
    body: string,
  ) => Result<typeof Note.Type>;
};

export interface RecordExplorerOptions<
  Row extends object,
  Detail extends object,
  Sort extends string,
> {
  readonly name: string;
  readonly row: Schema.Codec<Row>;
  readonly detail: Schema.Codec<Detail>;
  readonly sort?: Schema.Codec<Sort>;
  readonly sorts: readonly [Sort, ...Sort[]];
  readonly sortLabel?: (sort: Sort) => string;
  readonly key: (row: Row) => string;
  readonly caption: string;
  readonly fixedRowHeight?: number;
  readonly columns: readonly TableColumn<Row>[];
  readonly heading?: <M>(h: H<M>) => readonly Child<M>[];
  readonly inspectLabel?: (row: Row) => string;
  readonly inspector: <M>(h: H<M>, detail: Detail) => readonly Child<M>[];
  readonly load: (sort: Sort) => Result<readonly Row[]>;
  readonly inspect: (row: Row) => Result<Detail>;
  readonly comments?: CommentSource<Row>;
}

export function createRecordExplorer<
  Row extends object,
  Detail extends object,
  Sort extends string,
>(options: RecordExplorerOptions<Row, Detail, Sort>) {
  const { fixedRowHeight } = options;
  if (
    fixedRowHeight !== undefined &&
    (!Number.isFinite(fixedRowHeight) || fixedRowHeight <= 0)
  )
    throw new RangeError("fixedRowHeight must be a positive number of pixels.");
  const sortCodec: Schema.Codec<Sort> =
    options.sort ?? Schema.Literals(options.sorts);
  const decodeSort = Schema.decodeUnknownSync(sortCodec);
  const inspectLabel =
    options.inspectLabel ?? ((row: Row) => `Inspect ${options.key(row)}`);
  const list = recordList({
    row: options.row,
    query: sortCodec,
    error: Schema.String,
    load: options.load,
  });
  const inspection = recordInspector({
    name: options.name,
    row: options.row,
    detail: options.detail,
    error: Schema.String,
    key: options.key,
    inspect: options.inspect,
    ...(options.comments
      ? { comments: { ...options.comments, note: Note, cursor: Schema.String } }
      : {}),
  });
  const { columns } = options;
  const M = UiSchema.TaggedEnum({
    ...list.messageFields,
    ...inspection.messageFields,
    Sort: { sort: sortCodec },
    RetryList: {},
    MoreComments: {},
    RetryComments: {},
    RetryDetail: {},
  });
  const Model = Schema.Struct({
    ...list.Model.fields,
    ...inspection.Model.fields,
    sort: sortCodec,
  });
  type Model = typeof Model.Type;
  type Message = typeof M.Type;
  const load = (model: Model, sort: Sort) =>
    list.load<Model>({ ...model, selectedRow: Option.none(), sort }, sort);
  function update(
    model: Model,
    msg: Exclude<
      Message,
      { _tag: "MoreComments" | "RetryDetail" | "RetryComments" }
    >,
  ): Change<Model, Message, WorkflowCommand<"PostComment">> {
    switch (msg._tag) {
      case "Sort":
        return Option.isSome(model.postingId)
          ? { model }
          : load(model, msg.sort);
      case "RetryList":
        return load(model, model.sort);
      case "RecordBatch":
      case "RecordsFinished":
        return { model: list.update(model, msg) };
      case "Inspect":
      case "Close":
      case "Edit":
        if (Option.isSome(model.postingId)) return { model };
        break;
    }
    const changed = inspection.update(model, msg);
    return { model: changed.model, commands: changed.commands ?? [] };
  }
  type Reads = {
    detail: Parameters<typeof inspection.snapshot>[1];
    comments: Parameters<typeof inspection.commentRows>[2];
  };
  function view(model: Model, h: H<Message>, reads: Reads) {
    const action = (text: string, message: Message, disabled = false) =>
      h.button
        .attr("type", "button")
        .attr("tabindex", "0")
        .disabled(disabled)
        .on("click", message)
        .children(text);
    const status = (text: string) => h.p.attr("role", "status").children(text);
    const alert = (text: string) => h.p.attr("role", "alert").children(text);
    const selected = Option.getOrUndefined(model.selectedRow);
    const draft =
      selected && Object.hasOwn(model.commentDrafts, options.key(selected))
        ? model.commentDrafts[options.key(selected)]
        : undefined;
    const posting = Option.isSome(model.postingId);
    const page = Option.getOrUndefined(AsyncResult.value(reads.comments));
    const notes = selected
      ? inspection.commentRows(model, selected, reads.comments)
      : [];
    const reading = reads.comments.waiting || page?.more._tag === "Loading";
    const comments = options.comments;
    const readError =
      page?.more._tag === "Failed"
        ? page.more.error
        : Option.getOrUndefined(AsyncResult.error(reads.comments));
    const postError = Option.getOrUndefined(model.postError);
    const sort = h.label.children(
      "Sort by ",
      h.select
        .attr("aria-label", "Sort records")
        .value(model.sort)
        .disabled(posting)
        .on("change", ({ value }) => M.Sort({ sort: decodeSort(value) }))
        .children(
          options.sorts.map((value) =>
            h.option
              .attr("value", value)
              .children(options.sortLabel?.(value) ?? value),
          ),
        ),
    );
    const records = model.preview;
    const details = reads.detail;
    return h.main.class("record-explorer").children(
      ...(options.heading?.(h) ?? []),
      card(h, [
        panelHeader(h, {
          title: options.caption,
          actions: options.sorts.length > 1 ? [sort] : [],
        }),
        ...(records._tag === "Ready"
          ? records.rows.length
            ? [
                recordGrid(h, records.rows, {
                  caption: options.caption,
                  headers: [
                    ...columns.map((column) => column.header),
                    "Inspect",
                  ],
                  region: (div) =>
                    div
                      .attr("role", "region")
                      .attr("aria-label", options.caption)
                      .attr(
                        "data-fixed-rows",
                        fixedRowHeight === undefined ? undefined : "",
                      ),
                  ...(fixedRowHeight === undefined
                    ? {}
                    : {
                        virtual: {
                          dataset: String(model.loadGeneration),
                          itemSize: fixedRowHeight,
                          measure: false,
                        },
                      }),
                  key: options.key,
                  cells: (row) => {
                    const cells = [
                      ...columns.map((column) => column.cell(row)),
                      action(inspectLabel(row), M.Inspect({ row }), posting),
                    ];
                    return fixedRowHeight === undefined
                      ? cells
                      : cells.map((cell) =>
                          h.div
                            .class("record-fixed-cell")
                            .style({ height: `${fixedRowHeight}px` })
                            .children(cell),
                        );
                  },
                }),
              ]
            : [status("No matching records.")]
          : records._tag === "Failed"
            ? [
                alert(records.error),
                action("Retry loading records", M.RetryList()),
              ]
            : [status("Loading records…")]),
      ]),
      ...(selected
        ? [
            h.section
              .class("record-inspector card")
              .attr("aria-label", inspectLabel(selected))
              .children(
                panelHeader(h, {
                  title: inspectLabel(selected),
                  actions: [action("Close details", M.Close(), posting)],
                }),
                ...(details._tag === "Success"
                  ? options.inspector(h, details.value)
                  : details._tag === "Failure"
                    ? [
                        alert(
                          Option.getOrElse(
                            AsyncResult.error(details),
                            () => "Unable to load details.",
                          ),
                        ),
                        action("Retry loading details", M.RetryDetail()),
                      ]
                    : [status("Loading details…")]),
                ...(comments
                  ? [
                      h.h3.children("Comments"),
                      commentList(h, notes),
                      ...(reading
                        ? [status("Loading comments…")]
                        : readError
                          ? [
                              alert(readError),
                              action(
                                "Retry loading comments",
                                page?.more._tag === "Failed"
                                  ? M.MoreComments()
                                  : M.RetryComments(),
                              ),
                            ]
                          : page?.more._tag === "Available"
                            ? [action("Load older comments", M.MoreComments())]
                            : notes.length
                              ? []
                              : [h.p.children("No comments yet.")]),
                      h.form
                        .on(
                          "submit",
                          M.Post({
                            row: inspection.snapshot(selected, details),
                          }),
                          { preventDefault: true },
                        )
                        .children(
                          h.label.children(
                            "Add a comment",
                            h.textarea
                              .value(draft?.body ?? "")
                              .on("input", ({ value: body }) =>
                                M.Edit({ body }),
                              )
                              .attr("maxlength", "4000")
                              .disabled(posting),
                          ),
                          ...(!posting && postError ? [alert(postError)] : []),
                          h.button
                            .attr("type", "submit")
                            .disabled(posting || !(draft?.body ?? "").trim())
                            .children(posting ? "Posting…" : "Post comment"),
                        ),
                    ]
                  : []),
              ),
          ]
        : []),
    );
  }

  return Html.component({
    name: "RecordExplorer",
    restore: false,
    model: Model,
    message: M,
    queries: inspection.queries,
  })
    .make({
      init: () =>
        load(
          {
            ...list.init(),
            ...inspection.init(),
            sort: options.sorts[0],
          },
          options.sorts[0],
        ).model,
      update: ($, msg) => {
        if (msg._tag === "MoreComments") return $.loadMore("comments");
        if (msg._tag === "RetryDetail" || msg._tag === "RetryComments") {
          const command =
            msg._tag === "RetryDetail"
              ? inspection.refreshDetail
              : inspection.refreshComments;
          return Option.isSome($.model.selectedRow)
            ? $.run(command.make({ row: $.model.selectedRow.value }))
            : $.model;
        }
        const result = update($.model, msg);
        return $.set(result.model).run(...(result.commands ?? []));
      },
      subscriptions: ({ model }) => list.subscriptions(model),
      view: (h, model) => view(model, h, h.queries),
    })
    .pipe(Component.provide(inspection.layer));
}
