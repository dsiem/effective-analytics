import { Effect, Option, Schema } from "effect";
import { HttpServerRequest } from "effect/http";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
} from "effect/http-api";
import { CommentCounts, commentSchemas } from "./contracts/record-comments.js";
import { UUIDv4, Version } from "./contracts/fields.js";
import {
  SavedFilterPinPayload,
  SavedFilterSearch,
  savedFilterSchemas,
} from "./contracts/saved-filter-store.js";

export const collaborationCodes = {
  InvalidRequest: "invalid_request",
  PermissionDenied: "permission_denied",
  SavedFilterConflict: "saved_filter_conflict",
  SavedFilterNotFound: "saved_filter_not_found",
  ServiceUnavailable: "lakebase_unavailable",
} as const;

const errorBody = <C extends keyof typeof collaborationCodes>(
  tag: C,
  status: number,
) =>
  Schema.Struct({
    error: Schema.Struct({
      code: Schema.Literal(collaborationCodes[tag]),
      message: Schema.String,
    }),
  }).pipe(HttpApiSchema.status(status));
export const collaborationErrors = {
  InvalidRequest: errorBody("InvalidRequest", 400),
  PermissionDenied: errorBody("PermissionDenied", 403),
  SavedFilterNotFound: errorBody("SavedFilterNotFound", 404),
  SavedFilterConflict: errorBody("SavedFilterConflict", 409),
  ServiceUnavailable: errorBody("ServiceUnavailable", 503),
};
const storageErrors = [
  collaborationErrors.InvalidRequest,
  collaborationErrors.PermissionDenied,
  collaborationErrors.ServiceUnavailable,
] as const;
const saveErrors = [
  ...storageErrors,
  collaborationErrors.SavedFilterNotFound,
  collaborationErrors.SavedFilterConflict,
] as const;
export type CollaborationFailure =
  | {
      readonly _tag: Exclude<
        keyof typeof collaborationCodes,
        "ServiceUnavailable"
      >;
      readonly message: string;
    }
  | {
      readonly _tag: "ServiceUnavailable";
      readonly service: "lakebase";
      readonly message: string;
    };
type Body<E extends CollaborationFailure> = E extends CollaborationFailure
  ? { error: { code: (typeof collaborationCodes)[E["_tag"]]; message: string } }
  : never;

function response<E extends CollaborationFailure>(failure: E): Body<E>;
function response(failure: CollaborationFailure) {
  return {
    error: { code: collaborationCodes[failure._tag], message: failure.message },
  };
}

export const collaborationResponse = <A, E extends CollaborationFailure, R>(
  operation: Effect.Effect<A, E, R>,
) =>
  operation.pipe(
    Effect.tapError((error) =>
      error._tag === "ServiceUnavailable"
        ? Effect.logError("API dependency failed", {
            service: error.service,
            errorTag: error._tag,
          })
        : Effect.void,
    ),
    Effect.mapError(response<E>),
  );

export function savedFiltersGroup<
  const Name extends string,
  const Path extends `/${string}`,
  Filters extends Schema.Top,
>(name: Name, path: Path, filters: Filters) {
  const { SavedFilter, SavedFiltersPage, SavedFilterInput } =
    savedFilterSchemas(filters);
  return HttpApiGroup.make(name).add(
    HttpApiEndpoint.get("list", path, {
      query: SavedFilterSearch,
      success: SavedFiltersPage,
      error: storageErrors,
    }),
    HttpApiEndpoint.put("save", path, {
      payload: SavedFilterInput,
      success: SavedFilter,
      error: saveErrors,
    }),
    HttpApiEndpoint.patch("pin", `${path}/:id/pin`, {
      params: { id: UUIDv4 },
      payload: SavedFilterPinPayload,
      success: SavedFilter,
      error: saveErrors,
    }),
    HttpApiEndpoint.delete("remove", `${path}/:id`, {
      params: { id: UUIDv4 },
      query: {
        version: Schema.FiniteFromString.pipe(Schema.decodeTo(Version)),
      },
      success: Schema.Struct({ deleted: Schema.Literal(true) }),
      error: saveErrors,
    }),
  );
}

export function recordCommentsGroup<
  const Name extends string,
  Fields extends Schema.Struct.Fields,
  Search extends Schema.Top,
  Counts extends Schema.Top,
>(
  name: Name,
  config: {
    readonly path: `/${string}`;
    readonly countsPath: `/${string}`;
    readonly fields: Fields;
    readonly search: Search;
    readonly counts: Counts;
  },
) {
  const { Input, Comment, Page } = commentSchemas(config.fields);
  return HttpApiGroup.make(name).add(
    HttpApiEndpoint.get("list", config.path, {
      query: config.search,
      success: Page,
      error: storageErrors,
    }).annotate(HttpApi.QueryParseOptions, { onExcessProperty: "error" }),
    HttpApiEndpoint.get("counts", config.countsPath, {
      query: config.counts,
      success: CommentCounts,
      error: storageErrors,
    }),
    HttpApiEndpoint.post("add", config.path, {
      payload: Input,
      success: Comment,
      error: storageErrors,
    }),
  );
}

export function allowsWrite(request: HttpServerRequest.HttpServerRequest) {
  const { origin, referer, "sec-fetch-site": site } = request.headers;
  // Browsers compute this before a hosting proxy can rewrite the public URL.
  if (origin === "null") return false;
  if (site !== undefined) return site === "same-origin";
  if (origin === undefined && referer === undefined) return true;
  const target =
    URL.parse(request.originalUrl) ??
    Option.getOrUndefined(HttpServerRequest.toURL(request));
  const source = origin ?? URL.parse(referer ?? "")?.origin;
  return target !== undefined && source === target.origin;
}
