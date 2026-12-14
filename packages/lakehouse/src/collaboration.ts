import { Effect, Schema } from "effect";
import {
  CommentCounts,
  CommentCursor,
  commentSchemas,
  pageWindow,
  savedFilterSchemas,
  SavedFilterCursor,
  SavedFilterPin,
  SavedFilterSearch,
  UUIDv4,
  Version,
} from "@effective-analytics/workbench-core/contracts";
import {
  InvalidRequest,
  SavedFilterConflict,
  SavedFilterNotFound,
  permissionDenied,
  unavailable,
} from "@effective-analytics/workbench-core/errors";
import type * as DataApi from "./data-api.js";

type Database = Effect.Success<ReturnType<typeof DataApi.connect>>;
const failure = (error: DataApi.RpcError) =>
  error._tag === "PermissionDenied"
    ? error
    : unavailable("lakebase", "Collaboration is unavailable.", error);

export const RecordComments = {
  make<Snapshot, Encoded extends Schema.Json>({
    database,
    record,
    recordId,
  }: {
    readonly database: Database;
    readonly record: Schema.Codec<Snapshot, Encoded>;
    readonly recordId: (snapshot: Snapshot) => string;
  }) {
    const { Input, Comment } = commentSchemas({ record });
    const counts = database.rpc("ea_comment_counts", {
      input: Schema.Struct({ ids: Schema.Array(Schema.NonEmptyString) }),
      output: CommentCounts,
    });
    const list = database.rpc("ea_list_comments", {
      input: Schema.Struct({
        query: Schema.Struct({
          recordId: Schema.NonEmptyString,
          cursor: Schema.optionalKey(CommentCursor),
        }),
      }),
      output: Schema.Array(
        Schema.Struct({ ...Comment.fields, cursor: CommentCursor }),
      ),
    });
    const add = database.rpc("ea_add_comment", {
      input: Schema.Struct({
        draft: Schema.Struct({
          ...Input.fields,
          recordId: Schema.NonEmptyString,
        }),
      }),
      output: Schema.NullOr(Comment),
    });
    const page = pageWindow(25);
    return {
      counts: (ids: readonly string[]) =>
        counts({ ids }).pipe(Effect.mapError(failure)),
      list: (query: {
        readonly recordId: string;
        readonly cursor?: CommentCursor;
      }) =>
        list({ query }).pipe(
          Effect.mapError(failure),
          Effect.map((rows) =>
            page.fromRows(rows, {
              row: ({ cursor: _, ...row }) => row,
              cursor: (row) => row.cursor,
            }),
          ),
        ),
      add: Effect.fn("recordComments.add")(function* (
        draft: typeof Input.Type,
      ) {
        const row = yield* add({
          draft: { ...draft, recordId: recordId(draft.record) },
        }).pipe(
          Effect.mapError((error) =>
            error._tag === "InvalidRequest" ? error : failure(error),
          ),
        );
        if (!row)
          return yield* new InvalidRequest({
            message:
              "This comment was already submitted with different content. Edit the draft to post a new comment.",
          });
        return row;
      }),
    };
  },
};

export const SavedFilters = {
  make<F, Encoded extends Schema.JsonObject>({
    database,
    filters,
  }: {
    readonly database: Database;
    readonly filters: Schema.Codec<F, Encoded>;
  }) {
    const { SavedFilter, SavedFilterInput } = savedFilterSchemas(filters);
    const list = database.rpc("ea_list_filters", {
      input: Schema.Struct({ query: Schema.toType(SavedFilterSearch) }),
      output: Schema.Array(
        Schema.Struct({ ...SavedFilter.fields, cursor: SavedFilterCursor }),
      ),
    });
    const Command = Schema.Union([
      Schema.TaggedStruct("save", SavedFilterInput.fields),
      Schema.TaggedStruct("pin", { id: UUIDv4, ...SavedFilterPin.fields }),
      Schema.TaggedStruct("delete", { id: UUIDv4, version: Version }),
    ]);
    const update = database.rpc("ea_write_filter", {
      input: Schema.Struct({ command: Command }),
      output: Schema.Union([
        SavedFilter,
        Schema.Literals(["missing", "denied", "conflict", "deleted"]),
      ]),
    });
    const write = Effect.fn("savedFilters.write")(function* (
      command: typeof Command.Type,
    ) {
      const { id } = command;
      const result = yield* update({ command }).pipe(Effect.mapError(failure));
      switch (result) {
        case "missing":
          return yield* new SavedFilterNotFound({
            id,
            message:
              "These saved filters are no longer available. Your draft has not been saved.",
          });
        case "denied":
          return yield* permissionDenied(
            "Only the creator can change or delete these saved filters.",
          );
        case "conflict":
          return yield* new SavedFilterConflict({
            id,
            message:
              "These filters changed while you were editing. Reopen them to load the latest version before trying again.",
          });
        default:
          return result;
      }
    });
    const unexpected = () =>
      unavailable("lakebase", "Unexpected saved filter result.");
    const changed = Effect.fn(function* (
      input: Exclude<typeof Command.Type, { _tag: "delete" }>,
    ) {
      const row = yield* write(input);
      if (row === "deleted") return yield* unexpected();
      return row;
    });
    const page = pageWindow(24);
    return {
      list: (query: SavedFilterSearch) =>
        list({ query }).pipe(
          Effect.mapError(failure),
          Effect.map((rows) =>
            page.fromRows(rows, {
              row: ({ cursor: _, ...row }) => row,
              cursor: (row) => row.cursor,
            }),
          ),
        ),
      save: (draft: typeof SavedFilterInput.Type) =>
        changed({ ...draft, _tag: "save" }),
      pin: (id: string, input: SavedFilterPin) =>
        changed({ ...input, id, _tag: "pin" }),
      remove: Effect.fn(function* (id: string, version: number) {
        const result = yield* write({ _tag: "delete", id, version });
        if (result !== "deleted") return yield* unexpected();
      }),
    };
  },
};
