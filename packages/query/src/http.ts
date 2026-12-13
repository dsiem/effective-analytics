import type { ReadContract } from "./read.js";
import * as Q from "./query.js";
import type { DomainFields } from "./domain-row.js";
import { Schema, SchemaAST } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiError,
  HttpApiSchema,
} from "effect/http-api";

export const QueryFailed = Schema.TaggedStruct("QueryFailed", {}).pipe(
  HttpApiSchema.status(502),
);

/** The server uses the same success schema as the generated client. */
export interface Report extends ReadContract {
  readonly endpoint: HttpApiEndpoint.Constraint;
  readonly success: Schema.$Array<Schema.Top>;
}

type Contract<
  Input extends Schema.Top,
  Row extends Schema.Struct.Fields,
> = ReadContract<Input, Schema.Struct<Row>>;

/** Declare the public contract from a logical read, before providing sources. */
export function report<const Name extends string, Read extends Q.Query>(
  name: Name,
  read: Read,
): ReturnType<
  typeof declareReport<
    Name,
    ReturnType<typeof Q.inputSchema<Read>>,
    DomainFields<Read["fields"]>
  >
>;
/** Supply explicit schemas for custom SQL or application handlers. */
export function report<
  const Name extends string,
  Input extends Schema.Top,
  Row extends Schema.Struct.Fields,
>(
  name: Name,
  contract: Contract<Input, Row>,
): ReturnType<typeof declareReport<Name, Input, Row>>;
/** Opt into the declared row codec when its encoding is also the desired wire format. */
export function report<
  const Name extends string,
  Input extends Schema.Top,
  Row extends Schema.Struct.Fields,
>(
  name: Name,
  contract: Contract<Input, Row>,
  options: { readonly rowEncoding: "schema" },
): ReturnType<typeof declareReport<Name, Input, Row, Schema.Struct<Row>>>;
export function report(
  name: string,
  source: Q.Query | Contract<Schema.Top, Schema.Struct.Fields>,
  options?: { readonly rowEncoding: "schema" },
) {
  const contract =
    "kind" in source
      ? { payload: Q.inputSchema(source), row: Q.rowSchema(source) }
      : source;
  // A driver codec may encode domain values back to storage units.
  const responseRow =
    options?.rowEncoding === "schema"
      ? contract.row
      : Schema.toType(contract.row);
  return declareReport(name, contract, responseRow);
}

function declareReport<
  const Name extends string,
  Input extends Schema.Top,
  Row extends Schema.Struct.Fields,
  ResponseRow extends Schema.Top = Schema.toType<Schema.Struct<Row>>,
>(name: Name, options: Contract<Input, Row>, responseRow: ResponseRow) {
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name))
    throw new TypeError("Expected a single analytics endpoint name");
  if (!options.row.ast.propertySignatures.length)
    throw new TypeError("Expected at least one declared row column");
  const input = options.payload.ast;
  if (
    SchemaAST.isObjects(input) &&
    !input.propertySignatures.length &&
    !input.indexSignatures.length
  )
    throw new TypeError(
      "Use Schema.Record(Schema.String, Schema.Never) for an empty payload",
    );
  const success = Schema.Array(responseRow);
  const endpoint = HttpApiEndpoint.post(name, `/${name}`, {
    payload: options.payload,
    success,
    error: [HttpApiError.BadRequest, HttpApiError.Forbidden, QueryFailed],
  }).annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error" });
  return {
    endpoint,
    success,
    payload: options.payload,
    row: options.row,
  } as const satisfies Report;
}
