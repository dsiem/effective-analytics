import assert from "node:assert/strict";
import { Effect } from "effect";
import { type Compute, Provider, Q, Scalar } from "@effective-analytics/query";

const numbers = Q.relation("Numbers", { 0: Scalar.int4 }, [["0"]]);
const source = Q.union(
  Q.values({ 0: Scalar.int4 }, [{ 0: 1 }, { 0: 2 }]),
  Q.values({ "0": Scalar.int4 }, [{ "0": 2 }, { "0": 3 }]),
);
const minimum = Q.param("minimum", Scalar.int4);

function countExcept(excluded: readonly number[]) {
  const visible = Q.where(Q.from(numbers), (row) => {
    const matches = excluded.map((n) => Q.eq(row[0], n));
    return Q.and(Q.gte(row[0], minimum), Q.not(Q.or(...matches)));
  });
  return Q.provide(
    Q.groupCount(visible, () => ({}), "count"),
    Provider.bind(numbers, source),
  );
}

export function checkPortableReport<
  T extends string,
  D extends Compute.Dialect,
  E,
>(compute: Compute.QueryOperations<T, D, E>) {
  return Effect.gen(function* () {
    const events = Q.values({ at: Scalar.timestamp, amount: Scalar.double }, [
      { at: "2024-02-29 23:59:59.123456", amount: 1.25 },
      { at: "2024-02-29 00:00:00", amount: 3.75 },
      { at: "2024-03-01 00:00:00", amount: 5 },
    ]);
    const daily = Q.aggregate(
      Q.where(events, (row) =>
        Q.eq(Q.dateOf(row.at), Q.param("day", Scalar.date)),
      ),
      (row) => ({ day: Q.dateOf(row.at) }),
      ({ key, rows }) => ({
        day: key.day,
        last: rows.max((row) => row.at),
        total: rows.sum((row) => row.amount),
        average: rows.avg((row) => row.amount),
      }),
    );
    assert.deepEqual(yield* compute.run(daily, { day: "2024-02-29" }), [
      {
        day: "2024-02-29",
        last: "2024-02-29 23:59:59.123456",
        total: 5,
        average: 2.5,
      },
    ]);
    const all = yield* compute.plan(countExcept([]));
    assert.deepEqual(yield* compute.exactlyOne(all, { minimum: 1 }), {
      count: 3n,
    });
    assert.deepEqual(yield* compute.exactlyOne(all, { minimum: 2 }), {
      count: 2n,
    });
    assert.deepEqual(yield* compute.run(countExcept([2]), { minimum: 2 }), [
      { count: 1n },
    ]);
  });
}
