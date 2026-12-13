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

/** Declare a row contract and its independently composable POST endpoint. */
export function query<
  const Name extends string,
  Input extends Schema.Top,
  Row extends Schema.Struct.Fields,
>(
  name: Name,
  options: { readonly payload: Input; readonly row: Schema.Struct<Row> },
) {
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name))
    throw new TypeError("Expected a single analytics endpoint name");
  if (!options.row.ast.propertySignatures.length)
    throw new TypeError("Expected at least one declared row column");
  const rows = Schema.Array(options.row);
  const endpoint = HttpApiEndpoint.post(name, `/${name}`, {
    payload: options.payload,
    success: rows,
    error: [HttpApiError.BadRequest, HttpApiError.Forbidden, QueryFailed],
  }).annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error" });
  return { endpoint, input: options.payload, rows } as const;
}
