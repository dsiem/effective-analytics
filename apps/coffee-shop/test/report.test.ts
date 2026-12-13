import { test } from "node:test";
import assert from "node:assert/strict";
import { Effect, Option } from "effect";
import { days, localReport, parseFilters } from "../src/report.js";
import { page } from "../src/page.js";

test("rejects unknown days and drinks", () => {
  for (const search of ["day=2026-12-14", "day=invalid", "product=<script>"]) {
    assert.ok(Option.isNone(parseFilters(new URLSearchParams(search))));
  }
});

test("DuckDB binds each day on the same plan", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const read = yield* localReport;
        const defaults = Option.getOrThrow(parseFilters(new URLSearchParams()));
        assert.equal((yield* read.all({ day: defaults.day })).length, 23);
        for (const day of days) {
          const rows = yield* read.all({ day });
          assert.ok(rows.length > 0 && rows.every((row) => row.day === day));
        }
      }),
    ),
  );
});

test("a drink selection narrows receipts and preserves daily totals", () => {
  const filters = Option.getOrThrow(
    parseFilters(new URLSearchParams("product=Latte")),
  );
  const html = page(filters, [
    { day: days[0], time: "08:12", product: "Latte", cents: 450 },
    { day: days[0], time: "08:20", product: "Mocha", cents: 500 },
    { day: days[0], time: "08:32", product: "Latte", cents: 450 },
  ]);
  assert.match(html, /€14.00/);
  assert.match(html, /€4.67/);
  assert.match(html, /Latte · 2 orders · €9.00/);
  assert.match(html, /08:32.*08:12/);
  assert.doesNotMatch(html, /08:20/);
});

test("an unsold drink has zero revenue even when other drinks sold", () => {
  const day = days[0];
  const rows = [{ day, time: "08:20", product: "Mocha", cents: 500 }];
  const html = page({ day, product: "Latte" }, rows);
  assert.ok(html.includes("Latte · 0 orders · €0.00"));
  assert.ok(html.includes('<p class="wb-metric-value">€5.00</p>'));
  assert.doesNotMatch(html, /08:20/);
  assert.ok(
    page({ day, product: "All" }, rows).includes(
      "All drinks · 1 order · €5.00",
    ),
  );
});

test("zero-value sales render an empty bar and preserve product names as text", () => {
  const day = days[0];
  const html = page({ day, product: "All" }, [
    { day, time: "07:00", product: "Tea & <milk>", cents: 0 },
  ]);
  assert.match(html, /width:0%/);
  assert.match(html, /<span>Tea &amp; &lt;milk&gt;<\/span>/);
  assert.match(html, /<td>Tea &amp; &lt;milk&gt;<\/td>/);
  assert.match(html, /&amp;product=Tea%20%26%20%3Cmilk%3E/);
});
