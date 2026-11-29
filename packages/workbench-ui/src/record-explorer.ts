import { Html } from "@effect/ui/html";
import { Component } from "@effect/ui";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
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
const Notice = Schema.Struct({
  message: Schema.String,
  denied: Schema.Boolean,
});
type Notice = typeof Notice.Type;
type CommentRequests<Row, Error, ReadR, PostR> = {
  readonly list: (
    row: Row,
    cursor: string | null,
  ) => Effect.Effect<typeof Notes.Type, Error, ReadR>;
  readonly post: (
    row: Row,
    id: string,
    body: string,
  ) => Effect.Effect<typeof Note.Type, Error, PostR>;
};
type CommentSource<Row, Error, ReadR, PostR> =
  | (CommentRequests<Row, string, ReadR, PostR> & {
      readonly classifyError?: never;
    })
  | (CommentRequests<Row, Error, ReadR, PostR> & {
      readonly classifyError: (error: Error) => Notice;
    });
const ordinaryNotice = (message: string): Notice => ({
  message,
  denied: false,
});

export interface RecordExplorerOptions<
  Row extends object,
  Detail extends object,
  Sort extends string,
  Name extends string = string,
  CommentError = string,
  LoadR = never,
  DetailR = LoadR,
  ReadR = LoadR,
  PostR = ReadR,
> {
  readonly name: Name;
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
  readonly load: (sort: Sort) => Effect.Effect<readonly Row[], string, LoadR>;
  readonly inspect: (row: Row) => Effect.Effect<Detail, string, DetailR>;
  readonly comments?: CommentSource<Row, CommentError, ReadR, PostR>;
}

export function createRecordExplorer<
  Row extends object,
  Detail extends object,
  Sort extends string,
  const Name extends string = string,
  CommentError = string,
  LoadR = never,
  DetailR = LoadR,
  ReadR = LoadR,
  PostR = ReadR,
>(
  options: RecordExplorerOptions<
    Row,
    Detail,
    Sort,
    Name,
    CommentError,
    LoadR,
    DetailR,
    ReadR,
    PostR
  >,
) {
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
    name: options.name,
    row: options.row,
    query: sortCodec,
    error: Schema.String,
    load: options.load,
  });
  const { comments } = options;
  function withNotice<Error>(
    source: CommentRequests<Row, Error, ReadR, PostR>,
    classifyError: (error: Error) => Notice,
  ) {
    return {
      note: Note,
      cursor: Schema.String,
      ...(comments?.classifyError
        ? { isReadDenied: (notice: Notice) => notice.denied }
        : {}),
      list: (row: Row, cursor: string | null) =>
        source.list(row, cursor).pipe(Effect.mapError(classifyError)),
      post: (row: Row, id: string, body: string) =>
        source.post(row, id, body).pipe(Effect.mapError(classifyError)),
    };
  }
  const commentSource =
    comments?.classifyError !== undefined
      ? withNotice(comments, comments.classifyError)
      : comments && withNotice(comments, ordinaryNotice);
  const inspection = recordInspector<
    Row,
    Detail,
    typeof Note.Type,
    string,
    Notice,
    DetailR | ReadR | PostR,
    Name
  >({
    name: options.name,
    row: options.row,
    detail: options.detail,
    error: Notice,
    key: options.key,
    inspect: (row) =>
      options.inspect(row).pipe(Effect.mapError(ordinaryNotice)),
    ...(commentSource ? { comments: commentSource } : {}),
  });
  const { editor } = inspection;
  const { columns } = options;
  const M = UiSchema.TaggedEnum({
    ...list.messageFields,
    ...editor.messageFields,
    Inspect: { row: options.row },
    Close: {},
    Sort: { sort: sortCodec },
    RetryList: {},
    MoreComments: {},
    RetryComments: {},
    RetryDetail: {},
  });
  const Model = Schema.Struct({
    list: list.Model,
    editor: editor.Model,
    selectedRow: Schema.Option(options.row),
    sort: sortCodec,
  });
  type Model = typeof Model.Type;
  type Message = typeof M.Type;
  const load = (model: Model, sort: Sort): Model => ({
    ...model,
    list: list.load(model.list, sort),
    selectedRow: Option.none(),
    sort,
  });
  function update(
    model: Model,
    msg: Exclude<
      Message,
      { _tag: "MoreComments" | "RetryDetail" | "RetryComments" }
    >,
  ) {
    switch (msg._tag) {
      case "Sort":
        return Option.isSome(model.editor.postingId)
          ? { model }
          : { model: load(model, msg.sort) };
      case "RetryList":
        return { model: load(model, model.sort) };
      case "RecordBatch":
      case "RecordsFinished":
        return { model: { ...model, list: list.update(model.list, msg) } };
      case "Inspect":
      case "Close":
        if (Option.isSome(model.editor.postingId)) return { model };
        return {
          model: {
            ...model,
            editor: editor.update(model.editor, M.ClearCommentNotice()).model,
            selectedRow:
              msg._tag === "Inspect" ? Option.some(msg.row) : Option.none(),
          },
        };
      case "Edit":
        if (Option.isSome(model.editor.postingId)) return { model };
        break;
    }
    const next = editor.update(model.editor, msg);
    return { model: { ...model, editor: next.model }, commands: next.commands };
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
      selected &&
      Object.hasOwn(model.editor.commentDrafts, options.key(selected))
        ? model.editor.commentDrafts[options.key(selected)]
        : undefined;
    const posting = Option.isSome(model.editor.postingId);
    const page = Option.getOrUndefined(AsyncResult.value(reads.comments));
    const notes = selected
      ? inspection.commentRows(model.editor, selected, reads.comments)
      : [];
    const reading = reads.comments.waiting || page?.more._tag === "Loading";
    const denial = inspection.commentDenial(reads.comments);
    const moreFailure = !denial && page?.more._tag === "Failed";
    const readError =
      Option.getOrUndefined(AsyncResult.error(reads.comments)) ??
      denial?.error ??
      (moreFailure ? page.more.error : undefined);
    const postError = Option.getOrUndefined(model.editor.postError);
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
    const records = model.list.preview;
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
                          dataset: String(model.list.loadGeneration),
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
                          Option.getOrUndefined(AsyncResult.error(details))
                            ?.message ?? "Unable to load details.",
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
                              alert(readError.message),
                              action(
                                "Retry loading comments",
                                moreFailure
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
                                M.Edit({ rowId: options.key(selected), body }),
                              )
                              .attr("maxlength", "4000")
                              .disabled(posting),
                          ),
                          ...(!posting &&
                          postError?.rowId === options.key(selected)
                            ? [alert(postError.error.message)]
                            : []),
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
    name: options.name,
    restore: false,
    model: Model,
    message: M,
    queries: inspection.queries,
  })
    .make({
      init: () =>
        load(
          {
            list: list.init(),
            editor: editor.init(),
            selectedRow: Option.none(),
            sort: options.sorts[0],
          },
          options.sorts[0],
        ),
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
      subscriptions: ({ model }) => list.subscriptions(model.list),
      view: (h, model) => view(model, h, h.queries),
    })
    .pipe(Component.provide(Layer.merge(inspection.layer, editor.layer)));
}
