import { Schema } from "effect";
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
