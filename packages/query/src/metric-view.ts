import { Schema, Struct, type Types } from "effect";
import * as Scalar from "./scalar.js";
import { validMetricPart } from "./sql-dialect.js";
import { domainRow } from "./read-contract.js";

type Fields = Readonly<Record<string, Scalar.Any>>;
type Key<T> = keyof T & string;

// A union in one slot or a variable-length tail would make Pick promise
// columns that are absent at runtime.
type FixedProjection<T extends readonly string[]> = number extends T["length"]
  ? never
  : true extends Types.IsUnion<T>
    ? never
    : {
        [I in keyof T]: true extends Types.IsUnion<T[I]>
          ? never
          : {} extends Record<T[I], true>
            ? never
            : T[I];
      };

const operators = ["eq", "gte", "lte", "gt", "lt", "in"] as const;
export type Operator = (typeof operators)[number];

type Filters<Dimension extends string> = Readonly<
  Record<
    string,
    {
      readonly field: Dimension;
      readonly op: Operator;
      readonly required?: true;
    }
  >
>;

type FilterValue<S extends Schema.Top, Op> = Op extends "in"
  ? Schema.NonEmptyArray<Schema.toType<S>>
  : Op extends "eq"
    ? Schema.toType<S>
    : Schema.refine<NonNullable<S["Type"]>, Schema.toType<S>>;

type FilterField<
  S extends Schema.Top,
  Rule extends { op: Operator },
> = Rule extends { required: true }
  ? FilterValue<S, Rule["op"]>
  : Schema.optionalKey<FilterValue<S, Rule["op"]>>;

type FilterFields<D extends Fields, F extends Filters<Key<D>>> = {
  readonly [K in keyof F]: FilterField<D[F[K]["field"]]["schema"], F[K]>;
};

type FilterInput<
  D extends Fields,
  F extends Filters<Key<D>>,
> = keyof F extends never
  ? Schema.optionalKey<typeof Schema.Never>
  : Extract<F[keyof F], { required: true }> extends never
    ? Schema.optionalKey<Schema.Struct<FilterFields<D, F>>>
    : Schema.Struct<FilterFields<D, F>>;

function compileFilters<D extends Fields, F extends Filters<Key<D>>>(
  dimensions: D,
  filters: F | undefined,
) {
  const rules: Array<{
    readonly name: string;
    readonly field: F[keyof F]["field"];
    readonly op: Operator;
    readonly required: boolean;
    readonly scalar: D[F[keyof F]["field"]];
  }> = [];
  for (const name in filters) {
    const rule = filters[name];
    if (!rule || !Object.hasOwn(filters, name)) continue;
    const field: F[keyof F]["field"] = rule.field;
    const scalar = dimensions[field];
    if (!scalar || !Object.hasOwn(dimensions, field))
      throw new TypeError(`Unknown metric dimension: ${field}`);
    if (!operators.includes(rule.op))
      throw new TypeError(`Unknown metric operator for ${name}`);
    rules.push(
      Object.freeze({
        name,
        field,
        op: rule.op,
        scalar,
        required: rule.required === true,
      }),
    );
  }
  const entries = rules.map(({ name, scalar, op, required }) => {
    const value = Schema.toType(scalar.schema);
    const schema =
      op === "in"
        ? Schema.NonEmptyArray(value).check(Schema.isMaxLength(100))
        : op === "eq"
          ? value
          : value.pipe(Schema.refine((v) => v !== null));
    return [name, required ? schema : Schema.optionalKey(schema)] as const;
  });
  // Struct({}) accepts arbitrary values. Omit filters entirely for an unfiltered report.
  const schema = entries.length
    ? Schema.Struct(Object.fromEntries(entries))
    : Schema.Never;
  // Object.fromEntries loses the link between each filter key and its dimension.
  return {
    schema: (rules.some((rule) => rule.required)
      ? schema
      : Schema.optionalKey(schema)) as FilterInput<D, F>,
    filters: Object.freeze(rules),
  };
}

const maxRows = Schema.is(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })),
);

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
    [...Object.values(dimensionsByName), ...Object.values(measuresByName)].some(
      (c) => !Scalar.isScalar(c),
    )
  )
    throw new TypeError("Metric columns must be Query scalars");
  if (
    names.some((name) => !validMetricPart(name)) ||
    new Set(names.map((name) => name.toLowerCase())).size !== names.length
  )
    throw new TypeError("Metric columns need distinct, single-part names");

  return {
    select<
      const Group extends readonly [] | readonly [Key<D>, ...Key<D>[]],
      const Values extends readonly [Key<M>, ...Key<M>[]],
      const Rules extends Filters<Key<D>> = Record<never, never>,
    >(selection: {
      readonly dimensions: Group & FixedProjection<Group>;
      readonly measures: Values & FixedProjection<Values>;
      readonly filters?: Rules;
      readonly maxRows?: number;
    }) {
      const dimensions: readonly Group[number][] = Object.freeze([
        ...selection.dimensions,
      ]);
      const measures: readonly Values[number][] = Object.freeze([
        ...selection.measures,
      ]);
      const { schema, filters } = compileFilters(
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

      const maximum = selection.maxRows ?? 1000;
      if (!maxRows(maximum))
        throw new TypeError("maxRows must be an integer from 1 to 1000");
      const input = Schema.Struct({
        filters: schema,
        orderBy: Schema.optionalKey(
          Schema.Struct({
            field: Schema.Literals(selected),
            direction: Schema.Literals(["asc", "desc"]),
          }),
        ),
        limit: Schema.optionalKey(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum })),
        ),
      });
      const columns: Readonly<
        Pick<D, Group[number]> & Pick<M, Values[number]>
      > = Object.freeze({
        ...Struct.pick(dimensionsByName, dimensions),
        ...Struct.pick(measuresByName, measures),
      });
      return Object.freeze({
        input,
        row: domainRow(columns),
        selection: Object.freeze({
          dimensions,
          measures,
          filters,
          columns,
          defaultLimit: Math.min(100, maximum),
        }),
      });
    },
  };
}
