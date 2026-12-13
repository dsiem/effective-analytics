import { Schema, Struct, type Types } from "effect";
import { query } from "./query.js";

type Fields = Readonly<
  Record<
    string,
    Schema.Top & {
      readonly Type: string | number | boolean | bigint | Date | null;
    }
  >
>;
type Key<T> = keyof T & string;

// A union in one slot or a variable-length tail would make Pick promise
// columns that are absent at runtime.
type FixedProjection<T extends readonly string[]> = string extends T[number]
  ? never
  : number extends T["length"]
    ? never
    : true extends Types.IsUnion<T>
      ? never
      : { [I in keyof T]: true extends Types.IsUnion<T[I]> ? never : T[I] };

export type Operator = "eq" | "gte" | "lte" | "gt" | "lt" | "in";

type Filters<Dimension extends string> = Readonly<
  Record<
    string,
    {
      readonly field: Dimension;
      readonly op: Operator;
    }
  >
>;

type FilterValue<S extends Schema.Top, Op> = Op extends "in"
  ? Schema.NonEmptyArray<Schema.toType<S>>
  : Op extends "eq"
    ? Schema.toType<S>
    : Schema.refine<NonNullable<S["Type"]>, Schema.toType<S>>;

type FilterFields<D extends Fields, F extends Filters<Key<D>>> = {
  readonly [K in keyof F]: Schema.optionalKey<
    FilterValue<D[F[K]["field"]], F[K]["op"]>
  >;
};

function compileFilters<D extends Fields, F extends Filters<Key<D>>>(
  dimensions: D,
  filters: F,
) {
  const rules: Array<{
    readonly name: string;
    readonly field: F[keyof F]["field"];
    readonly op: Operator;
  }> = [];
  for (const name in filters) {
    const rule = filters[name];
    if (rule && Object.hasOwn(filters, name))
      rules.push(Object.freeze({ name, field: rule.field, op: rule.op }));
  }
  const entries = rules.map(({ name, field, op }) => {
    const dimension = dimensions[field];
    if (!dimension || !Object.hasOwn(dimensions, field))
      throw new TypeError(`Unknown metric dimension: ${field}`);
    const value = Schema.toType(dimension);
    const schema =
      op === "in"
        ? Schema.NonEmptyArray(value).check(Schema.isMaxLength(100))
        : op === "eq"
          ? value
          : value.pipe(Schema.refine((v) => v !== null));
    return [name, Schema.optionalKey(schema)] as const;
  });
  // Struct({}) accepts arbitrary values. Omit filters entirely for an unfiltered report.
  const schema = entries.length
    ? Schema.Struct(Object.fromEntries(entries))
    : Schema.Never;
  // Object.fromEntries loses the link between each filter key and its dimension.
  return {
    schema: schema as keyof F extends never
      ? typeof Schema.Never
      : Schema.Struct<FilterFields<D, F>>,
    filters: Object.freeze(rules),
    filterDimensions: Object.freeze(
      Struct.pick(
        dimensions,
        rules.map(({ field }) => field),
      ),
    ),
  };
}

const limit = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }));

/** Logical columns only. The server binds each report to a physical view. */
export function metricView<
  const D extends Fields,
  const M extends Fields,
>(fields: {
  readonly dimensions: D;
  readonly measures: M & Partial<Record<Key<D>, never>>;
}) {
  const dimensionsByName = { ...fields.dimensions };
  const measuresByName = { ...fields.measures };
  const names = [
    ...Object.keys(dimensionsByName),
    ...Object.keys(measuresByName),
  ];
  if (
    names.some((name) => !name.trim() || name.includes(".")) ||
    new Set(names.map((name) => name.toLowerCase())).size !== names.length
  )
    throw new TypeError("Metric columns need distinct, single-part names");

  return {
    select<
      const Name extends string,
      const Group extends readonly [] | readonly [Key<D>, ...Key<D>[]],
      const Values extends readonly [Key<M>, ...Key<M>[]],
      const Rules extends Filters<Key<D>>,
    >(
      name: Name,
      selection: {
        readonly dimensions: Group & FixedProjection<Group>;
        readonly measures: Values & FixedProjection<Values>;
        readonly filters: Rules;
      },
    ) {
      const dimensions = Object.freeze([...selection.dimensions]);
      const measures = Object.freeze([...selection.measures]);
      const { schema, filters, filterDimensions } = compileFilters(
        dimensionsByName,
        selection.filters,
      );
      const selected = [...dimensions, ...measures];
      if (
        !measures.length ||
        dimensions.some((key) => !Object.hasOwn(dimensionsByName, key)) ||
        measures.some((key) => !Object.hasOwn(measuresByName, key)) ||
        new Set(selected).size !== selected.length
      )
        throw new TypeError("Select distinct columns and at least one measure");

      const payload = Schema.Struct({
        filters: Schema.optionalKey(schema),
        orderBy: Schema.optionalKey(
          Schema.Struct({
            field: Schema.Literals(selected),
            direction: Schema.Literals(["asc", "desc"]),
          }),
        ),
        limit: Schema.optionalKey(limit),
      });
      const row = Schema.Struct({
        ...Struct.pick(dimensionsByName, dimensions),
        ...Struct.pick(measuresByName, measures),
      });
      return {
        ...query(name, { payload, row }),
        selection: { dimensions, measures, filters, filterDimensions },
      } as const;
    },
  };
}
