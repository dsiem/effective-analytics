import { Effect, Schema } from "effect";
import { Lakebase } from "@effective-analytics/databricks-lakebase";
import {
  CommentCounts,
  CommentCursor,
  commentSchemas,
  savedFilterSchemas,
  SavedFilterCursor,
  SavedFilterPin,
  SavedFilterTarget,
  SavedFilterSearch,
} from "@effective-analytics/workbench-core/contracts";
import {
  InvalidRequest,
  permissionDenied,
  unavailable,
} from "@effective-analytics/databricks-workspace";
import {
  SavedFilterConflict,
  SavedFilterNotFound,
} from "@effective-analytics/workbench-core/errors";
import { commentPage, filterPage } from "./pages.js";

export const method: typeof Lakebase.method = Lakebase.method;
export const layer: typeof Lakebase.layer = Lakebase.layer;
export type MethodError = Lakebase.MethodError;
export type Database = Lakebase.Database;

const failure = (error: Lakebase.MethodError) =>
  error._tag === "PermissionDenied" || error._tag === "InvalidRequest"
    ? error
    : unavailable("lakebase", "Collaboration is unavailable.", error);

export function comments<Snapshot, Encoded extends Schema.Json>(
  record: Schema.Codec<Snapshot, Encoded>,
  recordId: (snapshot: Snapshot) => string,
) {
  return Effect.gen(function* () {
    const { Input, Comment } = commentSchemas({ record });
    const counts = yield* Lakebase.method("ea_comment_counts", {
      parameter: "ids",
      input: Schema.Array(Schema.NonEmptyString),
      output: CommentCounts,
    });
    const Search = Schema.Struct({
      recordId: Schema.NonEmptyString,
      cursor: Schema.optionalKey(CommentCursor),
    });
    const list = yield* Lakebase.method("ea_list_comments", {
      parameter: "query",
      input: Search,
      output: Schema.Array(
        Schema.Struct({ ...Comment.fields, cursor: CommentCursor }),
      ),
    });
    const add = yield* Lakebase.method("ea_add_comment", {
      parameter: "draft",
      input: Schema.Struct({
        ...Input.fields,
        recordId: Schema.NonEmptyString,
      }),
      output: Schema.NullOr(Comment),
    });
    return {
      counts: (ids: readonly string[]) =>
        counts(ids).pipe(Effect.mapError(failure)),
      list: (query: typeof Search.Type) =>
        list(query).pipe(
          Effect.mapError(failure),
          Effect.map((rows) =>
            commentPage.fromRows(rows, {
              row: ({ cursor: _, ...row }) => row,
              cursor: (row) => row.cursor,
            }),
          ),
        ),
      add: Effect.fn("comments.add")(function* (draft: typeof Input.Type) {
        const row = yield* add({
          ...draft,
          recordId: recordId(draft.record),
        }).pipe(Effect.mapError(failure));
        if (!row)
          return yield* new InvalidRequest({
            message:
              "This comment was already submitted with different content. Edit the draft to post a new comment.",
          });
        return row;
      }),
    };
  });
}

export function savedFilters<F, Encoded extends Schema.JsonObject>(
  filters: Schema.Codec<F, Encoded>,
) {
  return Effect.gen(function* () {
    const { SavedFilter, SavedFilterInput } = savedFilterSchemas(filters);
    const list = yield* Lakebase.method("ea_list_filters", {
      parameter: "query",
      input: Schema.toType(SavedFilterSearch),
      output: Schema.Array(
        Schema.Struct({ ...SavedFilter.fields, cursor: SavedFilterCursor }),
      ),
    });
    const Command = Schema.Union([
      Schema.TaggedStruct("save", SavedFilterInput.fields),
      Schema.TaggedStruct("pin", SavedFilterPin.fields),
      Schema.TaggedStruct("delete", SavedFilterTarget.fields),
    ]);
    const update = yield* Lakebase.method("ea_write_filter", {
      parameter: "command",
      input: Command,
      output: Schema.Union([
        SavedFilter,
        Schema.Literals(["missing", "denied", "conflict", "deleted"]),
      ]),
    });
    const write = Effect.fn("savedFilters.write")(function* (
      command: typeof Command.Type,
    ) {
      const { id } = command;
      const result = yield* update(command).pipe(Effect.mapError(failure));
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
    return {
      list: (query: SavedFilterSearch) =>
        list(query).pipe(
          Effect.mapError(failure),
          Effect.map((rows) =>
            filterPage.fromRows(rows, {
              row: ({ cursor: _, ...row }) => row,
              cursor: (row) => row.cursor,
            }),
          ),
        ),
      save: (draft: typeof SavedFilterInput.Type) =>
        changed({ ...draft, _tag: "save" }),
      pin: (input: SavedFilterPin) => changed({ ...input, _tag: "pin" }),
      remove: Effect.fn(function* (target: SavedFilterTarget) {
        const result = yield* write({ ...target, _tag: "delete" });
        if (result !== "deleted") return yield* unexpected();
      }),
    };
  });
}
