import { Schema } from "effect";
import { CursorPage, CursorTimestamp } from "./cursor-page.js";
import { boundedText, UUIDv4, Version } from "./fields.js";
import { UserIdentity } from "./user-identity.js";

export const SavedViewVisibility = Schema.Literals(["private", "shared"]);
export type SavedViewVisibility = typeof SavedViewVisibility.Type;

export const SavedViewPin = Schema.Struct({
  version: Version,
  pinned: Schema.Boolean,
});
export type SavedViewPin = typeof SavedViewPin.Type;
export const SavedViewCursor = Schema.Struct({
  id: UUIDv4,
  pinned: Schema.Boolean,
  // Preserve PostgreSQL's microseconds when resuming the database ordering.
  updatedAt: CursorTimestamp,
});
export type SavedViewCursor = typeof SavedViewCursor.Type;
export const SavedViewSearch = Schema.Struct({
  cursor: Schema.optionalKey(Schema.fromJsonString(SavedViewCursor)),
  q: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  ids: Schema.optionalKey(
    Schema.fromJsonString(Schema.Array(UUIDv4).check(Schema.isMaxLength(5))),
  ),
});
export type SavedViewSearch = typeof SavedViewSearch.Type;

export const savedViewSchemas = <F extends Schema.Top>(filters: F) => {
  const SavedViewInput = Schema.Struct({
    id: UUIDv4,
    title: boundedText(160).check(Schema.isPattern(/\S/)),
    body: Schema.String.check(Schema.isMaxLength(10000)),
    filters,
    visibility: SavedViewVisibility,
    version: Schema.NullOr(Version),
  });
  const SavedView = Schema.Struct({
    ...SavedViewInput.fields,
    version: Version,
    pinned: Schema.Boolean,
    author: Schema.NullOr(UserIdentity),
    is_owner: Schema.Boolean,
    created_at: Schema.String,
    updated_at: Schema.String,
  });
  const SavedViewsPage = CursorPage(SavedView, SavedViewCursor);
  return { SavedViewInput, SavedView, SavedViewsPage };
};
