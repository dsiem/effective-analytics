import { Effect } from "effect";
import { Provider, Q, Report } from "@effective-analytics/query";
import * as DuckDB from "@effective-analytics/query/duckdb";
import { makeReport } from "./service.js";
import { Orders, report } from "./report.js";

const priorities = [
  "1-URGENT",
  "2-HIGH",
  "3-MEDIUM",
  "4-NOT SPECIFIED",
  "5-LOW",
];
const orders = priorities.flatMap((priority, i) =>
  Array.from({ length: 9 + ((i * 7) % 11) }, (_, j) => ({
    o_orderpriority: priority,
    o_orderdate: `1995-0${1 + ((i + j) % 9)}-${15 + i}`,
    o_orderstatus: j % 5 === 0 ? "P" : (j + i) % 3 === 0 ? "O" : "F",
  })),
);

// An undated order must never enter a date range.
export const fixtures = [
  ...orders,
  { o_orderpriority: "1-URGENT", o_orderdate: null, o_orderstatus: "O" },
];

export const demo = Effect.gen(function* () {
  const compute = yield* DuckDB.memory;
  const source = Provider.bind(Orders, Q.values(Orders.fields, fixtures));
  return yield* makeReport(Report.prepare(compute, Q.provide(report, source)));
});
