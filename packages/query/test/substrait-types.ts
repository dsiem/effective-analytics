import { Q, Scalar } from "@effective-analytics/query";
import { exportRead } from "@effective-analytics/query/substrait";
import {
  Scores,
  report,
  options,
  restricted,
  source,
  table,
} from "./substrait-fixture.js";
export const checks = [
  exportRead(report, options),
  // @ts-expect-error a logical relation still needs a provider
  exportRead(Q.from(Scores), options),
  // @ts-expect-error a provider-only parameter is required
  exportRead(restricted, { ...options, input: {} }),
  // @ts-expect-error thresholds are int4
  exportRead(report, { ...options, input: { minimum: "5" } }),
  // @ts-expect-error write plans cannot be exported
  exportRead(Q.insertInto(source, table), options),
  // @ts-expect-error consumer profile is pinned
  exportRead(report, { ...options, profile: "unknown" }),
];

const sets = table.pipe(
  Q.groupingSets(
    (r) => ({ score: r.score, id: r.id }),
    { total: [], each: ["score"], pair: ["id", "score"] },
    (rows) => ({ n: rows.count() }),
  ),
);
export const label: Q.Row<typeof sets>["dimension"] = "pair";
// @ts-expect-error labels come from set names, not dimension names
export const wrong: Q.Row<typeof sets>["dimension"] = "score";
Q.groupingSets(
  table,
  (r) => ({ id: r.id }),
  // @ts-expect-error unknown dimension name
  { bad: ["unknown"] },
  (rows) => ({ n: rows.count() }),
);
export const threshold = exportRead(
  Q.where(table, (r) => Q.gt(r.id, Q.param("limit", Scalar.int4))),
  { ...options, input: { limit: 3 } },
);
