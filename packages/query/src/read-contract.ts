import { Schema, SchemaAST } from "effect";

/** Shared domain schemas, independent of how a read runs or is served. */
export interface Contract<
  Input extends Schema.Top = Schema.Top,
  Row extends Schema.Top = Schema.Top,
> {
  readonly input: Input;
  readonly row: Row;
}

export function checkContract(
  options: Contract<Schema.Top, Schema.Struct<Schema.Struct.Fields>>,
) {
  if (!Object.keys(options.row.fields).length)
    throw new TypeError("Expected at least one declared row column");
  const input = options.input.ast;
  if (
    SchemaAST.isObjects(input) &&
    !input.propertySignatures.length &&
    !input.indexSignatures.length
  )
    throw new TypeError(
      "Use Schema.Record(Schema.String, Schema.Never) for an empty payload",
    );
}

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
