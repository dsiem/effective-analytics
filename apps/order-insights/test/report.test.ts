import { test } from "node:test";
import assert from "node:assert/strict";
import { Deferred, Effect, Fiber } from "effect";
import { demo } from "../src/demo.js";
import { defaults, maxGroups, parseFilters } from "../src/report.js";
import { makeReport } from "../src/service.js";
import { page } from "../src/page.js";

const source = { engine: "DuckDB", table: "Synthetic orders" } as const;

test("rejects malformed, reversed, ambiguous and out-of-domain filters", () => {
  for (const search of [
    "from=1995-02-31",
    "from=1996-01-01&to=1995-01-01",
    "status=Z",
    "status=O&status=F",
  ]) {
    assert.ok(parseFilters(new URLSearchParams(search)).error);
  }
  assert.deepEqual(parseFilters(new URLSearchParams()).filters, defaults);
});

test("DuckDB binds inclusive dates and filters the grouped counts by status", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const run = yield* demo;
        const day = { from: "1995-01-15", to: "1995-01-15" };
        assert.deepEqual((yield* run({ ...day, status: "P" })).rows, [
          { priority: "1-URGENT", status: "P", orders: 1n },
        ]);
        const empty = { ...day, status: "F" } as const;
        const none = yield* run(empty);
        assert.deepEqual(none.rows, []);
        assert.match(page(empty, source, none), /No matching orders/);
        const all = yield* run(defaults);
        assert.equal(
          all.rows.reduce((sum, row) => sum + row.orders, 0n),
          71n,
        );
        assert.match(page(defaults, source, all), /DuckDB · Demo data/);
        for (const status of ["O", "P", "F"] as const) {
          const result = yield* run({ ...defaults, status });
          assert.deepEqual(
            result.rows,
            all.rows.filter((row) => row.status === status),
          );
          assert.equal(result.readAt, all.readAt);
          if (status === "O")
            assert.equal(
              result.rows.reduce((sum, row) => sum + row.orders, 0n),
              18n,
            );
        }
      }),
    ),
  ));

test("each order contributes to one visible status bucket and labels are escaped", () => {
  const priority = "<script>";
  const open = { priority, status: "O", orders: 2n };
  const mixed = page(defaults, source, {
    rows: [
      open,
      { priority, status: null, orders: 3n },
      { priority, status: "Z", orders: 4n },
    ],
    readAt: 0,
  });
  assert.match(mixed, /&lt;script&gt;/);
  assert.doesNotMatch(mixed, /<script>/);
  assert.match(
    mixed,
    /<td>2<\/td><td>0<\/td><td>0<\/td><td>7<\/td>\s*<td><strong>9<\/strong>/,
  );
  const filtered = page({ ...defaults, status: "O" }, source, {
    rows: [open],
    readAt: 0,
  });
  assert.doesNotMatch(filtered, /class="(?:F|P|other)"/);
  assert.match(filtered, /<td>2<\/td><\/tr>/);
});

test("busy reports reject excess work and release slots on interruption", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const full = yield* Deferred.make<void>();
      let reads = 0;
      const run = yield* makeReport(
        Effect.succeed(() =>
          Effect.gen(function* () {
            if (++reads === 4) yield* Deferred.succeed(full, undefined);
            if (reads <= 4) return yield* Effect.never;
            return [];
          }),
        ),
      );
      const workers = yield* Effect.forkChild(
        Effect.forEach(
          ["01", "02", "03", "04"],
          (day) => run({ ...defaults, from: "1995-01-" + day }),
          { concurrency: "unbounded" },
        ),
      );
      yield* Deferred.await(full);
      const next = { ...defaults, from: "1995-01-05" };
      assert.equal((yield* Effect.flip(run(next)))._tag, "Busy");
      assert.equal(reads, 4);
      yield* Fiber.interrupt(workers);
      assert.deepEqual((yield* run(next)).rows, []);
    }),
  ));

test("excess groups fail without publishing a partial total", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const row = { priority: "1-URGENT", status: "O", orders: 1n };
      let calls = 0;
      const run = yield* makeReport(
        Effect.succeed(() =>
          Effect.succeed(
            Array.from(
              { length: ++calls === 1 ? maxGroups + 1 : 1 },
              () => row,
            ),
          ),
        ),
      );
      assert.equal((yield* Effect.flip(run(defaults)))._tag, "TooManyGroups");
      assert.deepEqual((yield* run(defaults)).rows, [row]);
    }),
  ));

test("valid fields survive errors and the window counts both endpoints", () => {
  const parse = (s: string) => parseFilters(new URLSearchParams(s));
  assert.deepEqual(parse("from=1993-02-01&to=1993-03-01&status=X").filters, {
    from: "1993-02-01",
    to: "1993-03-01",
    status: "all",
  });
  assert.equal(parse("from=bad&status=O").filters.status, "O");
  assert.ok(parse("staus=O").error);
  assert.equal(parse("from=1996-01-01&to=1996-12-31").error, undefined);
  assert.match(parse("from=1996-01-01&to=1997-01-01").error ?? "", /366/);
});

test("blank and missing priorities remain distinct in totals and on screen", () => {
  const html = page(defaults, source, {
    readAt: 0,
    rows: [
      { priority: null, status: "O", orders: 2n },
      { priority: "", status: "O", orders: 3n },
    ],
  });
  assert.match(html, /Blank<\/th>.*?<strong>3<\/strong>/s);
  assert.match(html, /Missing<\/th>.*?<strong>2<\/strong>/s);
  assert.match(html, /<b>5<\/b> orders/);
});

test("provider failures stay behind the reader boundary", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const run = yield* makeReport(
        Effect.fail({ _tag: "CatalogError", detail: "private" }),
      );
      const failure = yield* Effect.flip(run(defaults));
      assert.equal(failure._tag, "InvalidReport");
      assert.doesNotMatch(JSON.stringify(failure), /private/);
    }),
  ));
