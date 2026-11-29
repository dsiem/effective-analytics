import { workflowCommand, type WorkflowCommand } from "./workflow-command.js";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { Transition as Change } from "./transition.js";
import { Command, Component, Query, UiSchema } from "@effect/ui";

export function recordInspector<
  Row,
  Detail,
  Note extends { readonly id: string },
  Cursor,
  E,
  R = never,
>(options: {
  readonly name: string;
  readonly row: Schema.Codec<Row>;
  readonly detail: Schema.Codec<Detail>;
  readonly error: Schema.Codec<E>;
  readonly key: (row: Row) => string;
  readonly inspect: (row: Row) => Effect.Effect<Detail, E, R>;
  readonly comments?: {
    readonly note: Schema.Codec<Note>;
    readonly cursor: Schema.Codec<Cursor>;
    readonly list: (
      row: Row,
      cursor: Cursor | null,
    ) => Effect.Effect<
      { readonly rows: readonly Note[]; readonly nextCursor: Cursor | null },
      E,
      R
    >;
    readonly post: (
      row: Row,
      id: string,
      body: string,
    ) => Effect.Effect<Note, E, R>;
    readonly snapshot?: (row: Row, detail: Detail) => Row;
  };
}) {
  const note: Schema.Codec<Note> = options.comments?.note ?? Schema.Never;
  const cursor: Schema.Codec<Cursor> = options.comments?.cursor ?? Schema.Never;
  const Page = Schema.Struct({
    rows: Schema.Array(note),
    nextCursor: Schema.NullOr(cursor),
  });
  const DetailQuery = Query.Service<{ readonly recordQuery: "detail" }>()(
    options.name + "Detail",
    {
      args: { row: options.row },
      success: options.detail,
      error: options.error,
      staleTime: 0,
    },
  );
  const Comments = Query.InfiniteService<{
    readonly recordQuery: "comments";
  }>()(options.name + "Comments", {
    args: { row: options.row },
    page: Page,
    items: (page): readonly Note[] => page.rows,
    key: (note) => note.id,
    cursor,
    next: (page) => Option.fromNullishOr(page.nextCursor),
    error: options.error,
    staleTime: 0,
  });
  const { comments, key } = options;
  const detailLayer = DetailQuery.toLayer(
    Effect.map(
      Effect.context<R>(),
      (context) =>
        ({ row }) =>
          options.inspect(row).pipe(Effect.provideContext(context)),
    ),
  );
  const commentLayer = Comments.toLayer(
    Effect.map(
      Effect.context<R>(),
      (context) =>
        ({ row }, cursor) =>
          comments
            ? comments
                .list(row, Option.getOrNull(cursor))
                .pipe(Effect.provideContext(context))
            : Effect.never,
    ),
  );
  const refreshDetail = Command.make(
    options.name + "RefreshDetail",
    { args: { row: options.row } },
    ({ row }) =>
      DetailQuery.invalidate({ row }).pipe(Effect.as(Component.noop)),
  );
  const refreshComments = Command.make(
    options.name + "RefreshComments",
    { args: { row: options.row } },
    ({ row }) => Comments.invalidate({ row }).pipe(Effect.as(Component.noop)),
  );
  const Input = Schema.Struct({
    row: options.row,
    id: Schema.String,
    body: Schema.String,
  });
  const Draft = Schema.Union([
    Schema.Struct({
      state: Schema.Literals(["editing", "posting"]),
      body: Schema.String,
    }),
    Schema.Struct({ state: Schema.Literal("retry"), ...Input.fields }),
  ]);
  const Model = Schema.Struct({
    selectedRow: Schema.Option(options.row),
    confirmedNotes: Schema.Record(Schema.String, Schema.Array(note)),
    commentDrafts: Schema.Record(Schema.String, Draft),
    postingId: Schema.Option(Schema.String),
    postError: Schema.Option(options.error),
    posted: Schema.Option(Schema.String),
  });
  type State = typeof Model.Type;
  const messageFields = {
    Inspect: { row: options.row },
    Close: {},
    Edit: { body: Schema.String },
    Post: { row: options.row },
    PostedComment: {
      input: Input,
      result: Schema.Result(note, options.error),
    },
  };
  const M = UiSchema.TaggedEnum(messageFields);
  type Message = typeof M.Type;
  const post = workflowCommand(
    "PostComment",
    {
      row: options.row,
      body: Schema.String,
      retryId: Schema.NullOr(Schema.String),
    },
    M.cases.PostedComment,
    ({ row, body, retryId }) =>
      Effect.gen(function* () {
        if (!comments)
          return yield* Effect.die(
            "Posting requires a configured comment source",
          );
        const id = retryId ?? crypto.randomUUID();
        const input = { row, body, id };
        const result = yield* Effect.result(comments.post(row, id, body));
        return M.PostedComment({ input, result });
      }),
  );

  const init = (): State => ({
    selectedRow: Option.none(),
    confirmedNotes: {},
    commentDrafts: {},
    postingId: Option.none(),
    postError: Option.none(),
    posted: Option.none(),
  });

  function update<P extends State>(
    model: P,
    msg: Message,
  ): Change<
    P,
    Message,
    WorkflowCommand<"PostComment">,
    { readonly _tag: "CommentPosted"; readonly rowId: string }
  > {
    const selected = Option.getOrUndefined(model.selectedRow);
    const rowId = selected === undefined ? undefined : key(selected);
    const draft =
      rowId !== undefined && Object.hasOwn(model.commentDrafts, rowId)
        ? model.commentDrafts[rowId]
        : undefined;
    switch (msg._tag) {
      case "Inspect":
        return {
          model: {
            ...model,
            selectedRow: Option.some(msg.row),
            postError: Option.none(),
            posted: Option.none(),
          },
        };
      case "Close":
        return { model: { ...model, selectedRow: Option.none() } };
      case "Edit":
        if (rowId === undefined || draft?.body === msg.body) return { model };
        return {
          model: {
            ...model,
            commentDrafts: {
              ...model.commentDrafts,
              [rowId]: { state: "editing", body: msg.body },
            },
            postError: Option.none(),
            posted: Option.none(),
          },
        };
      case "Post": {
        if (
          rowId === undefined ||
          key(msg.row) !== rowId ||
          !comments ||
          Option.isSome(model.postingId) ||
          !draft?.body.trim()
        )
          return { model };
        const row = draft.state === "retry" ? draft.row : msg.row;
        return {
          model: {
            ...model,
            postingId: Option.some(rowId),
            commentDrafts: {
              ...model.commentDrafts,
              [rowId]: { state: "posting", body: draft.body },
            },
            postError: Option.none(),
            posted: Option.none(),
          },
          commands: [
            post.make({
              row,
              body: draft.body,
              retryId: draft.state === "retry" ? draft.id : null,
            }),
          ],
        };
      }
      case "PostedComment": {
        const id = Option.getOrUndefined(model.postingId);
        if (id === undefined || key(msg.input.row) !== id) return { model };
        const drafts = { ...model.commentDrafts };
        if (drafts[id]?.state === "posting") {
          if (msg.result._tag === "Failure")
            drafts[id] = { state: "retry", ...msg.input };
          else delete drafts[id];
        }
        const next: P = {
          ...model,
          commentDrafts: drafts,
          postingId: Option.none(),
          postError:
            msg.result._tag === "Failure" && rowId === id
              ? Option.some(msg.result.failure)
              : Option.none(),
          posted:
            msg.result._tag === "Success" ? Option.some(id) : Option.none(),
        };
        if (msg.result._tag === "Failure") return { model: next };
        const note = msg.result.success;
        const previous = Object.hasOwn(model.confirmedNotes, id)
          ? (model.confirmedNotes[id] ?? [])
          : [];
        return {
          model: {
            ...next,
            confirmedNotes: {
              ...next.confirmedNotes,
              [id]: [note, ...previous.filter((item) => item.id !== note.id)],
            },
          },
          outMessage: { _tag: "CommentPosted", rowId: id },
        };
      }
    }
  }

  const args = ({ model }: { model: State }) =>
    Option.match(model.selectedRow, {
      onNone: () => undefined,
      onSome: (row) => ({ row }),
    });
  const queries = {
    detail: { query: DetailQuery, args, restore: false, dropPrevious: true },
    comments: {
      query: Comments,
      args: (ctx: { model: State }) => (comments ? args(ctx) : undefined),
      restore: false,
      dropPrevious: true,
    },
  } as const;
  type Reads = {
    readonly detail: AsyncResult.AsyncResult<Detail, E>;
    readonly comments: AsyncResult.AsyncResult<
      Component.InfiniteData<typeof Comments>,
      E
    >;
  };
  function commentRows(model: State, row: Row, read: Reads["comments"]) {
    const id = key(row);
    const confirmed = Object.hasOwn(model.confirmedNotes, id)
      ? (model.confirmedNotes[id] ?? [])
      : [];
    const loaded = Option.getOrUndefined(AsyncResult.value(read))?.items ?? [];
    if (!confirmed.length) return loaded;
    const known = new Set(loaded.map((note) => note.id));
    return [...confirmed.filter((note) => !known.has(note.id)), ...loaded];
  }
  return {
    Model,
    queries,
    refreshDetail,
    refreshComments,
    commentRows,
    layer: Layer.mergeAll(detailLayer, commentLayer, post.layer),
    snapshot: (row: Row, detail: Reads["detail"]) =>
      comments?.snapshot && AsyncResult.isSuccess(detail)
        ? comments.snapshot(row, detail.value)
        : row,
    messageFields,
    Message: M,
    init,
    update,
  };
}
