import { selectedRecord } from "./selected-record.js";
import { workflowCommand } from "./workflow-command.js";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { Transition as Change } from "./transition.js";
import { Command, Component, Query, UiSchema } from "@effect/ui";

export function commentThread<
  const Name extends string,
  Row,
  Note extends { readonly id: string },
  Cursor,
  E,
  ReadR,
  PostR,
>(options: {
  readonly name: Name;
  readonly row: Schema.Codec<Row>;
  readonly key: (row: Row) => string;
  readonly note: Schema.Codec<Note>;
  readonly cursor: Schema.Codec<Cursor>;
  readonly error: Schema.Codec<E>;
  readonly isReadDenied?: (error: E) => boolean;
  readonly list: (
    row: Row,
    cursor: Cursor | null,
  ) => Effect.Effect<
    {
      readonly rows: readonly Note[];
      readonly nextCursor: Cursor | null;
    },
    E,
    ReadR
  >;
  readonly post: (
    row: Row,
    id: string,
    body: string,
  ) => Effect.Effect<Note, E, PostR>;
}) {
  const { key, note, cursor, isReadDenied } = options;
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
  const prefix = `@dsiem/workbench-ui/CommentThread/${options.name}` as const;
  const commentsName = `${prefix}/Comments` as const;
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
  const commentLayer = Comments.toLayer(
    Effect.map(
      Effect.context<ReadR>(),
      (context) =>
        ({ row }, cursor) =>
          Effect.suspend(() => {
            const read = { rowId: key(row), sequence: ++commentSequence };
            return options.list(row, Option.getOrNull(cursor)).pipe(
              Effect.map((page) => ({ ...page, read })),
              Effect.provideContext(context),
              // A load-more failure is temporary in the cache. A terminal page
              // keeps the denial visible through every failed refresh.
              Effect.catchIf(
                (error) => isReadDenied?.(error) ?? false,
                (error) => Effect.succeed(DeniedPage.make({ error })),
              ),
            );
          }),
    ),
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
        const id = retryId ?? crypto.randomUUID();
        const input = { row, body, id };
        const result = yield* Effect.result(options.post(row, id, body));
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
        if (Option.isSome(model.postingId) || !draft?.body.trim())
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
  const query = <Context>(select: (ctx: Context) => Row | undefined) =>
    ({
      query: Comments,
      ...selectedRecord(select),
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
    }) as const;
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
    query,
    refresh: (row: Row) => refreshComments.make({ row }),
    denial: commentDenial,
    rows: commentRows,
    layer: commentLayer,
  };
}
