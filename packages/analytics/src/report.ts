import { Q } from "@effective-analytics/query";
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

type Fields = Readonly<Record<string, { readonly schema: Schema.Top }>>;
export type DomainFields<F extends Fields> = {
  readonly [K in keyof F]: Schema.toType<F[K]["schema"]>;
};

export function domainRow<F extends Fields>(
  fields: F,
): Schema.Struct<DomainFields<F>>;
export function domainRow(fields: Fields) {
  return Schema.Struct(
    Object.fromEntries(
      Object.entries(fields).map(([name, column]) => [
        name,
        Schema.toType(column.schema),
      ]),
    ),
  );
}

type Contract<Input extends Schema.Top, Row extends Schema.Struct.Fields> = {
  readonly payload: Input;
  readonly row: Schema.Struct<Row>;
};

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
export function report(
  name: string,
  source: Q.Query | Contract<Schema.Top, Schema.Struct.Fields>,
) {
  return declareReport(
    name,
    "kind" in source
      ? { payload: Q.inputSchema(source), row: domainRow(source.fields) }
      : source,
  );
}

function declareReport<
  const Name extends string,
  Input extends Schema.Top,
  Row extends Schema.Struct.Fields,
>(name: Name, options: Contract<Input, Row>) {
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
  const rows = Schema.Array(options.row);
  const endpoint = HttpApiEndpoint.post(name, `/${name}`, {
    payload: options.payload,
    success: rows,
    error: [HttpApiError.BadRequest, HttpApiError.Forbidden, QueryFailed],
  }).annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error" });
  return { endpoint, input: options.payload, rows } as const;
}
