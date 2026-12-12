import { Option, Schema, Struct } from "effect";
import { Q, Scalar } from "@effective-analytics/query";

export const Orders = Q.relation("Orders", {
  o_orderdate: Scalar.nullable(Scalar.date),
  o_orderpriority: Scalar.nullable(Scalar.text),
  o_orderstatus: Scalar.nullable(Scalar.text),
});

const selected = Q.where(Q.from(Orders), (order) =>
  Q.between(
    order.o_orderdate,
    Q.param("from", Scalar.date),
    Q.param("to", Scalar.date),
  ),
);
const counts = Q.groupCount(
  selected,
  (order) => ({
    priority: order.o_orderpriority,
    status: order.o_orderstatus,
  }),
  "orders",
);

export const maxGroups = 64;
export const report = Q.take(counts, Q.literal(Scalar.int4, maxGroups + 1));

export const statuses = {
  O: "Open",
  P: "Partially fulfilled",
  F: "Fulfilled",
};
const Status = Schema.Literals(["all", ...Struct.keys(statuses)]);
export type Range = Q.Input<typeof report>;
export type Filters = Range & { readonly status: typeof Status.Type };
export type Row = Q.Row<typeof report>;

export const bounds = { min: "1992-01-01", max: "1998-12-31", days: 366 };
export const defaults = {
  from: "1995-01-01",
  to: "1995-12-31",
  status: "all",
} satisfies Filters;

const date = Schema.decodeUnknownOption(Scalar.date.schema);
const status = Schema.decodeUnknownOption(Status);
type Selection = { filters: Filters; error?: string; field?: keyof Filters };

export function parseFilters(params: URLSearchParams): Selection {
  const values = {
    from: date(params.get("from") ?? defaults.from),
    to: date(params.get("to") ?? defaults.to),
    status: status(params.get("status") ?? defaults.status),
  };
  const filters = {
    from: Option.getOrElse(values.from, () => defaults.from),
    to: Option.getOrElse(values.to, () => defaults.to),
    status: Option.getOrElse(values.status, () => defaults.status),
  };
  for (const field of Struct.keys(values)) {
    if (Option.isNone(values[field]) || params.getAll(field).length > 1)
      return {
        filters,
        field,
        error: `Choose one valid value for “${field}”.`,
      };
  }
  for (const name of params.keys())
    if (!Object.hasOwn(values, name))
      return {
        filters,
        error: `Unknown filter “${name}”. Use from, to and status.`,
      };
  const { from, to } = filters;
  if (from > to)
    return {
      filters,
      field: "from",
      error: "The start date must be on or before the end date.",
    };
  if (from < bounds.min || to > bounds.max)
    return {
      filters,
      field: from < bounds.min ? "from" : "to",
      error: `Choose dates between ${bounds.min} and ${bounds.max}.`,
    };
  if (Date.parse(to) - Date.parse(from) >= bounds.days * 86_400_000)
    return {
      filters,
      field: "to",
      error: `Choose at most ${bounds.days} days, including both dates.`,
    };
  return { filters };
}
