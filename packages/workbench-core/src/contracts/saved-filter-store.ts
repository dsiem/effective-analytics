import { Schema } from "effect";
import { CursorPage, CursorTimestamp } from "./cursor-page.js";
import { boundedText, UUIDv4, Version } from "./fields.js";
import { UserIdentity } from "./user-identity.js";

export const SavedFilterVisibility = Schema.Literals(["private", "shared"]);
export type SavedFilterVisibility = typeof SavedFilterVisibility.Type;

export const SavedFilterPinPayload = Schema.Struct({
  version: Version,
  pinned: Schema.Boolean,
});
export type SavedFilterPinPayload = typeof SavedFilterPinPayload.Type;
export const SavedFilterPin = Schema.Struct({
  id: UUIDv4,
  ...SavedFilterPinPayload.fields,
});
export type SavedFilterPin = typeof SavedFilterPin.Type;
export const SavedFilterTarget = Schema.Struct({
  id: UUIDv4,
  version: Version,
});
export type SavedFilterTarget = typeof SavedFilterTarget.Type;

export const SavedFilterCursor = Schema.Struct({
  id: UUIDv4,
  pinned: Schema.Boolean,
  // Preserve PostgreSQL's microseconds when resuming the database ordering.
  updatedAt: CursorTimestamp,
});
export type SavedFilterCursor = typeof SavedFilterCursor.Type;
export const SavedFilterSearch = Schema.Struct({
  cursor: Schema.optionalKey(Schema.fromJsonString(SavedFilterCursor)),
  q: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  ids: Schema.optionalKey(
    Schema.fromJsonString(Schema.Array(UUIDv4).check(Schema.isMaxLength(5))),
  ),
});
export type SavedFilterSearch = typeof SavedFilterSearch.Type;

export const savedFilterSchemas = <F extends Schema.Top>(filters: F) => {
  const SavedFilterInput = Schema.Struct({
    id: UUIDv4,
    title: boundedText(160).check(Schema.isPattern(/\S/)),
    body: Schema.String.check(Schema.isMaxLength(10000)),
    filters,
    visibility: SavedFilterVisibility,
    version: Schema.NullOr(Version),
  });
  const SavedFilter = Schema.Struct({
    ...SavedFilterInput.fields,
    version: Version,
    pinned: Schema.Boolean,
    author: Schema.NullOr(UserIdentity),
    is_owner: Schema.Boolean,
    created_at: Schema.String,
    updated_at: Schema.String,
  });
  const SavedFiltersPage = CursorPage(SavedFilter, SavedFilterCursor);
  return { SavedFilterInput, SavedFilter, SavedFiltersPage };
};
