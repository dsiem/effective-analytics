import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Option, Schema } from "effect";
import { Q } from "@effective-analytics/query";
import { bars, chart, groupKey } from "../src/chart.js";
import { AppRoute, payloadFor, sharedSearch } from "../src/navigation.js";
import { local } from "../src/read.js";
import { initial, limit, records, preview } from "../src/report.js";

test("the preview contract and chart agree on synthetic data", async () => {
  const rows = await Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(local, ({ run, provider }) =>
        run(Q.provide(preview, provider), initial),
      ),
    ),
  );
  assert.ok(rows.length > 0 && rows.length <= limit);
  assert.ok(Schema.is(records.success)(rows));
  const groups = bars(rows);
  assert.equal(
    groups.reduce((n, group) => n + group.rows.length, 0),
    rows.length,
  );
  for (const group of groups) {
    assert.equal(group.value, chart.measure(group.rows));
    assert.deepEqual(
      group.rows,
      rows.filter((row) => chart.group(row) === chart.group(group.rows[0]!)),
    );
  }
});

test("group links preserve identity independently of labels and display order", () => {
  const values = [
    null,
    "",
    "(null)",
    "(empty)",
    "~null",
    "~empty",
    "Café + A & B/#",
    9007199254740993n,
  ];
  const keys = values.map(groupKey);
  assert.equal(new Set(keys).size, values.length);
  for (const group of keys) {
    const href = AppRoute.Rows.href({ search: { group } });
    assert.equal(
      new URL(href, "https://example.test").searchParams.get("group"),
      group,
    );
  }
});

test("shared filters travel between pages and invalid links disable reads", () => {
  const overview = Option.getOrThrow(AppRoute.parse("/?group=Cove"));
  const search = sharedSearch(overview);
  assert.equal(AppRoute.Groups.href({ search }), "/groups?group=Cove");
  for (const path of ["/rows?group=", "/groups?group=A&group=B"]) {
    const route = Option.getOrThrow(AppRoute.parse(path));
    assert.equal(payloadFor(route), undefined);
  }
});
