import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiError,
  HttpApiSchema,
} from "effect/http-api";

export const QueryFailed = Schema.TaggedStruct("QueryFailed", {}).pipe(
  HttpApiSchema.status(502),
);

/** A POST endpoint whose client returns decoded rows. Prefix the group to mount it. */
export function query<
  const Name extends string,
  Input extends Schema.Top,
  Row extends Schema.Top,
>(name: Name, options: { readonly payload: Input; readonly row: Row }) {
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name))
    throw new TypeError("Expected a single analytics endpoint name");
  const rows = Schema.Array(options.row);
  const endpoint = HttpApiEndpoint.post(name, `/${name}`, {
    payload: options.payload,
    success: rows,
    error: [HttpApiError.Forbidden, QueryFailed],
  }).annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error" });
  return Object.assign(endpoint, { input: options.payload, rows } as const);
}
