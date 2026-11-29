import { workflowCommand } from "./workflow-command.js";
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
  const Name extends string = string,
>(options: {
  readonly name: Name;
  readonly row: Schema.Codec<Row>;
  readonly detail: Schema.Codec<Detail>;
  readonly error: Schema.Codec<E>;
  readonly key: (row: Row) => string;
  readonly inspect: (row: Row) => Effect.Effect<Detail, E, R>;
  readonly comments?: {
    readonly note: Schema.Codec<Note>;
    readonly cursor: Schema.Codec<Cursor>;
    readonly isReadDenied?: (error: E) => boolean;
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
  const { comments, key } = options;
  const note: Schema.Codec<Note> = comments?.note ?? Schema.Never;
  const cursor: Schema.Codec<Cursor> = comments?.cursor ?? Schema.Never;
  const isReadDenied = comments?.isReadDenied;
  // Cached pages can outlive the instances using this query.
  let commentSequence = 0;
  const CommentRead = Schema.Struct({
    rowId: Schema.String,
    sequence: Schema.Int,
  });
  const CommentPage = Schema.Struct({
    read: CommentRead,
    rows: Schema.Array(note),
    nextCursor: Schema.NullOr(cursor),
  });
  const DeniedPage = Schema.TaggedStruct("ReadDenied", {
    error: options.error,
  });
  const prefix = `@dsiem/workbench-ui/RecordInspector/${options.name}` as const;
  const detailName = `${prefix}/Detail` as const;
  const commentsName = `${prefix}/Comments` as const;
  const DetailQuery = Query.Service<{
    readonly recordQuery: typeof detailName;
  }>()(detailName, {
    args: { row: options.row },
    success: options.detail,
    error: options.error,
    staleTime: 0,
  });
  const Comments = Query.InfiniteService<{
    readonly recordQuery: typeof commentsName;
  }>()(commentsName, {
    args: { row: options.row },
    page: Schema.Union([CommentPage, DeniedPage]),
    items: (page): readonly Note[] => ("rows" in page ? page.rows : []),
    key: (note) => note.id,
    cursor,
    next: (page) =>
      "nextCursor" in page
        ? Option.fromNullishOr(page.nextCursor)
        : Option.none(),
    error: options.error,
    staleTime: 0,
    idleTimeToLive: isReadDenied ? 0 : undefined,
  });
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
            ? Effect.suspend(() => {
                const read = { rowId: key(row), sequence: ++commentSequence };
                return comments.list(row, Option.getOrNull(cursor)).pipe(
                  Effect.map((page) => ({ ...page, read })),
                  Effect.provideContext(context),
                  // A load-more failure is temporary in the cache. A terminal page
                  // keeps the denial visible through every failed refresh.
                  Effect.catchIf(
                    (error) => isReadDenied?.(error) ?? false,
                    (error) => Effect.succeed(DeniedPage.make({ error })),
                  ),
                );
              })
            : Effect.never,
    ),
  );
  const refreshDetail = Command.make(
    `${prefix}/RefreshDetail`,
    { args: { row: options.row } },
    ({ row }) =>
      DetailQuery.invalidate({ row }).pipe(Effect.as(Component.noop)),
  );
  const refreshComments = Command.make(
    `${prefix}/RefreshComments`,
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
    unreconciledNotes: Schema.Record(
      Schema.String,
      Schema.Array(Schema.Struct({ note, sequence: Schema.Int })),
    ),
    commentDrafts: Schema.Record(Schema.String, Draft),
    postingId: Schema.Option(Schema.String),
    postError: Schema.Option(
      Schema.Struct({ rowId: Schema.String, error: options.error }),
    ),
    posted: Schema.Option(Schema.String),
  });
  type State = typeof Model.Type;
  const messageFields = {
    ClearCommentNotice: {},
    Edit: { rowId: Schema.String, body: Schema.String },
    Post: { row: options.row },
    CommentReadChanged: { read: Schema.Option(CommentRead) },
    PostedComment: {
      input: Input,
      sequence: Schema.Int,
      result: Schema.Result(note, options.error),
    },
  };
  const M = UiSchema.TaggedEnum(messageFields);
  type Message = typeof M.Type;
  const post = workflowCommand(
    `${prefix}/PostComment`,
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
        return M.PostedComment({ input, result, sequence: ++commentSequence });
      }),
  );

  const init = (): State => ({
    unreconciledNotes: {},
    commentDrafts: {},
    postingId: Option.none(),
    postError: Option.none(),
    posted: Option.none(),
  });

  const notesFor = (model: State, rowId: string) =>
    Object.hasOwn(model.unreconciledNotes, rowId)
      ? (model.unreconciledNotes[rowId] ?? [])
      : [];

  function update(
    model: State,
    msg: Message,
  ): Change<
    State,
    Message,
    Layer.Success<typeof post.layer>,
    { readonly _tag: "CommentPosted"; readonly rowId: string }
  > {
    const draftFor = (id: string) =>
      Object.hasOwn(model.commentDrafts, id)
        ? model.commentDrafts[id]
        : undefined;
    switch (msg._tag) {
      case "ClearCommentNotice":
        return {
          model: { ...model, postError: Option.none(), posted: Option.none() },
        };
      case "Edit": {
        const { rowId } = msg;
        if (draftFor(rowId)?.body === msg.body) return { model };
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
      }
      case "Post": {
        const rowId = key(msg.row);
        const draft = draftFor(rowId);
        if (!comments || Option.isSome(model.postingId) || !draft?.body.trim())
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
      case "CommentReadChanged": {
        if (Option.isNone(msg.read)) return { model };
        const { rowId, sequence } = msg.read.value;
        const current = notesFor(model, rowId);
        const remaining = current.filter((entry) => entry.sequence > sequence);
        if (remaining.length === current.length) return { model };
        const unreconciledNotes = { ...model.unreconciledNotes };
        if (remaining.length > 0) unreconciledNotes[rowId] = remaining;
        else delete unreconciledNotes[rowId];
        return { model: { ...model, unreconciledNotes } };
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
        const next: State = {
          ...model,
          commentDrafts: drafts,
          postingId: Option.none(),
          postError:
            msg.result._tag === "Failure"
              ? Option.some({ rowId: id, error: msg.result.failure })
              : Option.none(),
          posted:
            msg.result._tag === "Success" ? Option.some(id) : Option.none(),
        };
        if (msg.result._tag === "Failure") return { model: next };
        const note = msg.result.success;
        const previous = notesFor(model, id);
        return {
          model: {
            ...next,
            unreconciledNotes: {
              ...next.unreconciledNotes,
              [id]: [
                { note, sequence: msg.sequence },
                ...previous.filter((entry) => entry.note.id !== note.id),
              ],
            },
          },
          outMessage: { _tag: "CommentPosted", rowId: id },
        };
      }
    }
  }

  type Selection = { readonly selectedRow: Option.Option<Row> };
  const args = ({ model }: { model: Selection }) =>
    Option.match(model.selectedRow, {
      onNone: () => undefined,
      onSome: (row) => ({ row }),
    });
  type Thread = AsyncResult.AsyncResult<
    Component.InfiniteData<typeof Comments>,
    E
  >;
  type CommentData = Component.InfiniteData<typeof Comments>;
  const deniedPage = (data: CommentData | undefined) =>
    data?.pages.find((page) => "_tag" in page);
  const firstPageRead = (data: CommentData | undefined) => {
    const firstPage = data?.pages[0];
    return firstPage && "read" in firstPage ? firstPage.read : undefined;
  };
  const queries = {
    detail: { query: DetailQuery, args, restore: false, dropPrevious: true },
    comments: {
      query: Comments,
      args: (ctx: { model: Selection }) => (comments ? args(ctx) : undefined),
      onChange: (thread: Thread) =>
        M.CommentReadChanged({
          read: Option.fromNullishOr(
            AsyncResult.isSuccess(thread) &&
              !thread.waiting &&
              !deniedPage(thread.value)
              ? firstPageRead(thread.value)
              : undefined,
          ),
        }),
      restore: false,
      dropPrevious: true,
    },
  } as const;
  type Reads = {
    readonly detail: AsyncResult.AsyncResult<Detail, E>;
    readonly comments: Thread;
  };
  const commentDenial = (read: Thread) =>
    deniedPage(Option.getOrUndefined(AsyncResult.value(read)));

  function commentRows(model: State, row: Row, read: Thread) {
    const loaded = Option.getOrUndefined(AsyncResult.value(read));
    if (isReadDenied && (!loaded || deniedPage(loaded))) return [];
    const id = key(row);
    const items = loaded?.items ?? [];
    const firstPage = firstPageRead(loaded);
    const confirmed = notesFor(model, id).filter(
      (entry) => firstPage?.rowId !== id || entry.sequence > firstPage.sequence,
    );
    if (!confirmed.length) return items;
    const known = new Set(items.map((note) => note.id));
    return [
      ...confirmed
        .map((entry) => entry.note)
        .filter((note) => !known.has(note.id)),
      ...items,
    ];
  }
  return {
    editor: {
      Model,
      messageFields,
      Message: M,
      init,
      update,
      layer: post.layer,
    },
    queries,
    refreshDetail,
    refreshComments,
    commentDenial,
    commentRows,
    layer: Layer.merge(detailLayer, commentLayer),
    snapshot: (row: Row, detail: Reads["detail"]) =>
      comments?.snapshot && AsyncResult.isSuccess(detail)
        ? comments.snapshot(row, detail.value)
        : row,
  };
}
