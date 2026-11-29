import { Html } from "@effect/ui/html";
import { Component } from "@effect/ui";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { UiSchema } from "@effect/ui";
import { type Child, type H, card, panelHeader } from "./primitives.js";
import { recordGrid } from "./record-grid.js";
import { recordDetail } from "./record-detail.js";
import { commentThread } from "./comment-thread.js";
import { recordList } from "./record-list.js";
import type { TableColumn } from "./report.js";
export { recordList, type RecordPage } from "./record-list.js";
export { recordDetail, commentThread };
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

export interface Options<
  Row extends object,
  Detail extends object,
  Sort extends string,
  Name extends string = string,
  LoadR = never,
  DetailR = LoadR,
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
}

function explorerParts<
  Row extends object,
  Detail extends object,
  Sort extends string,
  const Name extends string = string,
  LoadR = never,
  DetailR = LoadR,
>(options: Options<Row, Detail, Sort, Name, LoadR, DetailR>) {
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
  const detail = recordDetail({
    name: options.name,
    row: options.row,
    detail: options.detail,
    error: Schema.String,
    inspect: options.inspect,
  });
  const { columns } = options;
  const messageFields = {
    ...list.messageFields,
    Inspect: { row: options.row },
    Close: {},
    Sort: { sort: sortCodec },
    RetryList: {},
    RetryDetail: {},
  };
  const M = UiSchema.TaggedEnum(messageFields);
  const Model = Schema.Struct({
    list: list.Model,
    selectedRow: Schema.Option(options.row),
    sort: sortCodec,
  });
  type Model = typeof Model.Type;
  type Message = typeof M.Type;
  const init = (): Model => ({
    list: list.load(list.init(), options.sorts[0]),
    selectedRow: Option.none(),
    sort: options.sorts[0],
  });
  function update(
    model: Model,
    message: Exclude<Message, { _tag: "RetryDetail" }>,
  ): Model {
    switch (message._tag) {
      case "Sort":
      case "RetryList": {
        const sort = message._tag === "Sort" ? message.sort : model.sort;
        return {
          list: list.load(model.list, sort),
          selectedRow: Option.none(),
          sort,
        };
      }
      case "RecordBatch":
      case "RecordsFinished":
        return { ...model, list: list.update(model.list, message) };
      case "Inspect":
        return { ...model, selectedRow: Option.some(message.row) };
      case "Close":
        return { ...model, selectedRow: Option.none() };
    }
  }
  function view<Extra = never>(
    model: Model,
    h: H<Message | Extra>,
    details: AsyncResult.AsyncResult<Detail, string>,
    navigationLocked = false,
    discussion?: (row: Row) => readonly Child<Message | Extra>[],
  ) {
    const { action, status, alert } = controls(h);
    const selected = Option.getOrUndefined(model.selectedRow);
    const sort = h.label.children(
      "Sort by ",
      h.select
        .attr("aria-label", "Sort records")
        .value(model.sort)
        .disabled(navigationLocked)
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
                      action(
                        inspectLabel(row),
                        M.Inspect({ row }),
                        navigationLocked,
                      ),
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
                action(
                  "Retry loading records",
                  M.RetryList(),
                  navigationLocked,
                ),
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
                  actions: [
                    action("Close details", M.Close(), navigationLocked),
                  ],
                }),
                ...(details._tag === "Success"
                  ? options.inspector(h, details.value)
                  : details._tag === "Failure"
                    ? [
                        alert(
                          Option.getOrUndefined(AsyncResult.error(details)) ??
                            "Unable to load details.",
                        ),
                        action("Retry loading details", M.RetryDetail()),
                      ]
                    : [status("Loading details…")]),
                ...(discussion?.(selected) ?? []),
              ),
          ]
        : []),
    );
  }
  const select = ({ model }: { model: Model }) =>
    Option.getOrUndefined(model.selectedRow);
  return {
    Model,
    Message: M,
    messageFields,
    init,
    update,
    view,
    select,
    detail,
    list,
  };
}

function controls<M>(h: H<M>) {
  return {
    action: (text: string, message: M, disabled = false) =>
      h.button
        .attr("type", "button")
        .attr("tabindex", "0")
        .disabled(disabled)
        .on("click", message)
        .children(text),
    status: (text: string) => h.p.attr("role", "status").children(text),
    alert: (text: string) => h.p.attr("role", "alert").children(text),
  };
}

export function make<
  Row extends object,
  Detail extends object,
  Sort extends string,
  const Name extends string = string,
  LoadR = never,
  DetailR = LoadR,
>(
  options: Options<Row, Detail, Sort, Name, LoadR, DetailR> & {
    readonly comments?: never;
  },
) {
  const base = explorerParts(options);
  return Html.component({
    name: options.name,
    restore: false,
    model: base.Model,
    message: base.Message,
    queries: { detail: base.detail.query(base.select) },
  })
    .make({
      init: base.init,
      update: ($, msg) =>
        msg._tag === "RetryDetail"
          ? Option.isSome($.model.selectedRow)
            ? $.run(base.detail.refresh($.model.selectedRow.value))
            : $.model
          : base.update($.model, msg),
      subscriptions: ({ model }) => base.list.subscriptions(model.list),
      view: (h, model) => base.view(model, h, h.queries.detail),
    })
    .pipe(Component.provide(base.detail.layer));
}

export function makeWithComments<
  Row extends object,
  Detail extends object,
  Sort extends string,
  const Name extends string = string,
  CommentError = string,
  LoadR = never,
  DetailR = LoadR,
  ReadR = never,
  PostR = never,
>(
  options: Options<Row, Detail, Sort, Name, LoadR, DetailR> & {
    readonly comments: CommentSource<Row, CommentError, ReadR, PostR>;
  },
) {
  const base = explorerParts(options);
  const { comments } = options;
  function withNotice<Error>(
    source: CommentRequests<Row, Error, ReadR, PostR>,
    classifyError: (error: Error) => Notice,
  ) {
    return {
      note: Note,
      cursor: Schema.String,
      ...(comments.classifyError
        ? { isReadDenied: (notice: Notice) => notice.denied }
        : {}),
      list: (row: Row, cursor: string | null) =>
        source.list(row, cursor).pipe(Effect.mapError(classifyError)),
      post: (row: Row, id: string, body: string) =>
        source.post(row, id, body).pipe(Effect.mapError(classifyError)),
    };
  }
  const source = comments.classifyError
    ? withNotice(comments, comments.classifyError)
    : withNotice(comments, ordinaryNotice);
  const thread = commentThread({
    name: options.name,
    row: options.row,
    key: options.key,
    error: Notice,
    ...source,
  });
  const { editor } = thread;
  const Model = Schema.Struct({ ...base.Model.fields, editor: editor.Model });
  const M = UiSchema.TaggedEnum({
    ...base.messageFields,
    ...editor.messageFields,
    MoreComments: {},
    RetryComments: {},
  });
  type Message = typeof M.Type;
  function discussion(
    h: H<Message>,
    model: typeof editor.Model.Type,
    selected: Row,
    read: Parameters<typeof thread.rows>[2],
  ) {
    const { action, status, alert } = controls(h);
    const rowId = options.key(selected);
    const draft = Object.hasOwn(model.commentDrafts, rowId)
      ? model.commentDrafts[rowId]
      : undefined;
    const posting = Option.isSome(model.postingId);
    const page = Option.getOrUndefined(AsyncResult.value(read));
    const notes = thread.rows(model, selected, read);
    const reading = read.waiting || page?.more._tag === "Loading";
    const denial = thread.denial(read);
    const moreFailure = !denial && page?.more._tag === "Failed";
    const readError =
      Option.getOrUndefined(AsyncResult.error(read)) ??
      denial?.error ??
      (moreFailure ? page.more.error : undefined);
    const postError = Option.getOrUndefined(model.postError);
    return [
      h.h3.children("Comments"),
      commentList(h, notes),
      ...(reading
        ? [status("Loading comments…")]
        : readError
          ? [
              alert(readError.message),
              action(
                "Retry loading comments",
                moreFailure ? M.MoreComments() : M.RetryComments(),
              ),
            ]
          : page?.more._tag === "Available"
            ? [action("Load older comments", M.MoreComments())]
            : notes.length
              ? []
              : [h.p.children("No comments yet.")]),
      h.form
        .on("submit", M.Post({ row: selected }), { preventDefault: true })
        .children(
          h.label.children(
            "Add a comment",
            h.textarea
              .value(draft?.body ?? "")
              .on("input", ({ value: body }) => M.Edit({ rowId, body }))
              .attr("maxlength", "4000")
              .disabled(posting),
          ),
          ...(!posting && postError?.rowId === rowId
            ? [alert(postError.error.message)]
            : []),
          h.button
            .attr("type", "submit")
            .disabled(posting || !(draft?.body ?? "").trim())
            .children(posting ? "Posting…" : "Post comment"),
        ),
    ];
  }
  return Html.component({
    name: options.name,
    restore: false,
    model: Model,
    message: M,
    queries: {
      detail: base.detail.query(base.select),
      comments: thread.query(base.select),
    },
  })
    .make({
      init: () => ({ ...base.init(), editor: editor.init() }),
      update: ($, msg) => {
        const model = $.model;
        const posting = Option.isSome(model.editor.postingId);
        switch (msg._tag) {
          case "MoreComments":
            return $.loadMore("comments");
          case "RetryComments":
            return Option.isSome(model.selectedRow)
              ? $.run(thread.refresh(model.selectedRow.value))
              : model;
          case "RetryDetail":
            return Option.isSome(model.selectedRow)
              ? $.run(base.detail.refresh(model.selectedRow.value))
              : model;
          case "Inspect":
          case "Close":
            return posting
              ? model
              : {
                  ...base.update(model, msg),
                  editor: editor.update(model.editor, M.ClearCommentNotice())
                    .model,
                };
          case "Sort":
          case "RetryList":
            return posting
              ? model
              : { ...base.update(model, msg), editor: model.editor };
          case "RecordBatch":
          case "RecordsFinished":
            return { ...base.update(model, msg), editor: model.editor };
          case "Edit":
            if (posting) return model;
        }
        const next = editor.update(model.editor, msg);
        return $.evolve({ editor: next.model }).run(...(next.commands ?? []));
      },
      subscriptions: ({ model }) => base.list.subscriptions(model.list),
      view: (h, model) =>
        base.view<Message>(
          model,
          h,
          h.queries.detail,
          Option.isSome(model.editor.postingId),
          (row) => discussion(h, model.editor, row, h.queries.comments),
        ),
    })
    .pipe(
      Component.provide(
        Layer.mergeAll(base.detail.layer, thread.layer, editor.layer),
      ),
    );
}
