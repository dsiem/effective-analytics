import { Option, Schema } from "effect";
import type { TripSummary } from "./trips.js";
import { boundedText, Day } from "./schema.js";

const dates = ["pickup_at", "dropoff_at"] as const;
const measures = ["distance", "duration", "fare"] as const;
const zips = ["pickup_zip", "dropoff_zip"] as const;
const fields = [...dates, ...measures, ...zips] as const;
export const TripField = Schema.Literals(fields);
const disabled = Schema.optionalKey(Schema.Literal(true));

const Decimal = boundedText(64).check(
  Schema.isPattern(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/),
  Schema.makeFilter((value) => Number.isFinite(Number(value))),
);
const ZipText = boundedText(32).check(
  Schema.makeFilter((value) => value.trim().length > 0),
);

function comparisons<const Field extends string>(
  field: Schema.Codec<Field, Field>,
  value: Schema.Codec<string, string>,
  ordered: (low: string, high: string) => boolean,
) {
  return [
    Schema.Struct({
      disabled,
      field,
      op: Schema.Literals(["eq", "neq", "gt", "gte", "lt", "lte"]),
      values: Schema.Tuple([value]),
    }),
    Schema.Struct({
      disabled,
      field,
      op: Schema.Literal("between"),
      values: Schema.Tuple([value, value]).check(
        Schema.makeFilter(([low, high]) => ordered(low, high)),
      ),
    }),
  ] as const;
}

const Filter = Schema.Union([
  ...comparisons(Schema.Literals(dates), Day, (a, b) => a <= b),
  ...comparisons(
    Schema.Literals(measures),
    Decimal,
    (a, b) => Number(a) <= Number(b),
  ),
  Schema.Struct({
    disabled,
    field: Schema.Literals(zips),
    op: Schema.Literals(["in", "notIn"]),
    values: Schema.NonEmptyArray(ZipText).check(Schema.isMaxLength(50)),
  }),
  Schema.Struct({
    disabled,
    field: Schema.Literals(zips),
    op: Schema.Literals(["contains", "startsWith"]),
    values: Schema.Tuple([ZipText]),
  }),
]);

export const TripRefinement = Schema.Struct({
  match: Schema.Literals(["all", "any"]),
  filters: Schema.Array(Filter).check(Schema.isMaxLength(12)),
  sorts: Schema.Array(
    Schema.Struct({
      field: TripField,
      direction: Schema.Literals(["asc", "desc"]),
    }),
  ).check(
    Schema.isMaxLength(fields.length),
    Schema.makeFilter(
      (sorts) => new Set(sorts.map(({ field }) => field)).size === sorts.length,
    ),
  ),
});

export type TripRefinement = typeof TripRefinement.Type;
const Json = Schema.fromJsonString(TripRefinement);
export const decodeRefinement = Schema.decodeSync(Json);
const parse = Schema.decodeOption(Json);
export const maxTripRefinementLength = 8000;
export const TripRefinementText = boundedText(maxTripRefinementLength).check(
  Schema.makeFilter(
    (value) =>
      Option.isSome(parse(value)) || "Invalid trip filters or sorting.",
  ),
);

function predicate({
  field,
  op,
  values,
}: TripRefinement["filters"][number]): (row: TripSummary) => boolean {
  switch (op) {
    case "in":
    case "notIn": {
      const choices = new Set(values.map((value) => value.toLowerCase()));
      return (row) => choices.has(row[field].toLowerCase()) === (op === "in");
    }
    case "startsWith":
    case "contains": {
      const term = values[0].toLowerCase();
      return (row) =>
        op === "startsWith"
          ? row[field].toLowerCase().startsWith(term)
          : row[field].toLowerCase().includes(term);
    }
  }
  const day = field === "pickup_at" || field === "dropoff_at";
  const read = (row: TripSummary) =>
    day ? row[field].slice(0, 10) : row[field];
  const parse = (input: string) => (day ? input : Number(input));
  const first = parse(values[0]);
  switch (op) {
    case "eq":
      return (row) => read(row) === first;
    case "neq":
      return (row) => read(row) !== first;
    case "gt":
      return (row) => read(row) > first;
    case "gte":
      return (row) => read(row) >= first;
    case "lt":
      return (row) => read(row) < first;
    case "lte":
      return (row) => read(row) <= first;
    case "between": {
      const last = parse(values[1]);
      return (row) => {
        const actual = read(row);
        return actual >= first && actual <= last;
      };
    }
  }
}

/** Input order is the warehouse preset and breaks ties between explicit sort keys. */
export function refineTrips(
  rows: readonly TripSummary[],
  query: TripRefinement,
): readonly TripSummary[] {
  const { match, filters, sorts } = query;
  const tests = filters.filter((rule) => !rule.disabled).map(predicate);
  const matching = !tests.length
    ? rows
    : rows.filter((row) =>
        match === "all"
          ? tests.every((test) => test(row))
          : tests.some((test) => test(row)),
      );
  if (!sorts.length) return matching;
  return matching.toSorted((a, b) => {
    for (const { field, direction } of sorts) {
      if (a[field] === b[field]) continue;
      const order = a[field] < b[field] ? -1 : 1;
      return direction === "asc" ? order : -order;
    }
    return 0;
  });
}
