import assert from "node:assert/strict";
import { test } from "node:test";
import { BigDecimal, Effect } from "effect";
import { Provider, Q, Scalar } from "@effective-analytics/query";
import { pageWindow } from "@effective-analytics/workbench-core/contracts";
import { localCompute } from "../src/read.js";

// Whole-selection measures and paged details share a join and a filter.
const Hubs = Q.relation("Hubs", { id: Scalar.int4, city: Scalar.text });
const Shipments = Q.relation("Shipments", {
  id: Scalar.int8,
  hub: Scalar.int4,
  minutesLate: Scalar.nullable(Scalar.int4),
  charge: Scalar.sparkDecimal(12, 2),
});
const city = Q.param("city", Scalar.nullable(Scalar.text));
const selection = Q.innerJoin(
  Q.from(Shipments),
  Q.from(Hubs),
  (s, h) => Q.eq(s.hub, h.id),
  (s, h) => ({ ...s, city: h.city }),
).pipe(Q.where((r) => Q.or(Q.isNull(city), Q.eq(r.city, city))));

// SUM may widen the source scale. Check for sub-cent digits before rescaling.
function cents(text: string) {
  const amount = BigDecimal.fromStringUnsafe(text);
  if (BigDecimal.normalize(amount).scale > 2)
    throw new RangeError("Expected whole cents");
  return BigDecimal.scale(amount, 2).value;
}

test("money totals allow trailing zeros without losing precision", () => {
  assert.equal(cents("456.800000000"), 45680n);
  assert.equal(cents("-123456789012345678.32"), -12345678901234567832n);
  assert.throws(() => cents("0.001"), RangeError);
});

const summary = Q.aggregate(
  selection,
  (r) => ({ city: r.city }),
  ({ key, rows }) => ({
    ...key,
    shipped: rows.count(),
    charges: rows.sum((r) => r.charge),
    late: rows.countIf((r) => Q.gt(r.minutesLate, 0)),
    delay: rows.sum((r) => Q.when(Q.gt(r.minutesLate, 0), r.minutesLate)),
  }),
);

// Only the detail query uses a cursor. The ordering key must be unique.
const page = pageWindow(2);
const after = Q.param("after", Scalar.nullable(Scalar.int8));
const details = selection.pipe(
  Q.where((r) => Q.or(Q.isNull(after), Q.gt(r.id, after))),
  Q.orderBy((r) => [Q.asc(r.id)]),
  Q.take(Q.literal(Scalar.int4, page.fetchLimit)),
);

test("paging preserves totals and never skips the lookahead row", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const compute = yield* localCompute;
        const fixtures = Provider.merge(
          Provider.bind(
            Hubs,
            Q.values(Hubs.fields, [
              { id: 1, city: "Oslo" },
              { id: 2, city: "Lyon" },
            ]),
          ),
          Provider.bind(
            Shipments,
            Q.values(Shipments.fields, [
              { id: 5n, hub: 1, minutesLate: null, charge: "9.80" },
              { id: 1n, hub: 1, minutesLate: 4, charge: "3.10" },
              { id: 2n, hub: 2, minutesLate: 7, charge: "8.75" },
              { id: 3n, hub: 1, minutesLate: -2, charge: "5.25" },
              { id: 4n, hub: 1, minutesLate: 3, charge: "1.50" },
            ]),
          ),
        );
        const reads = yield* compute.prepare({
          totals: Q.provide(summary, fixtures),
          records: Q.provide(details, fixtures),
        });
        const input = { city: "Oslo" };
        const [total] = yield* reads.totals.all(input);
        assert.ok(total && total.charges !== null);
        const { charges, ...counts } = total;
        assert.equal(cents(charges), 1965n);
        assert.deepEqual(counts, {
          city: "Oslo",
          shipped: 4n,
          late: 2n,
          delay: 7n,
        });
        const load = (cursor: bigint | null) =>
          reads.records
            .all({ ...input, after: cursor })
            .pipe(
              Effect.map((rows) =>
                page.fromRows(rows, { row: (r) => r, cursor: (r) => r.id }),
              ),
            );
        const first = yield* load(null);
        assert.deepEqual(
          first.rows.map((r) => r.charge),
          ["3.10", "5.25"],
        );
        assert.equal(first.nextCursor, 3n);
        const second = yield* load(first.nextCursor);
        assert.deepEqual(
          second.rows.map((r) => r.id),
          [4n, 5n],
        );
        assert.equal(second.nextCursor, null);
        assert.deepEqual(yield* reads.totals.all({ city: "Missing" }), []);
      }),
    ),
  ));
