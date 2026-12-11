import assert from "node:assert/strict";
import { test } from "node:test";
import { Option } from "effect";
import { pagePaths } from "@effective-analytics/taxi-contracts/page-paths";
import {
  appliedFilters,
  AppRoute,
  restoreScope,
  tripSettings,
} from "../src/app/route";

const parse = (url: string) => Option.getOrThrow(AppRoute.parse(url));
test("route constructors match the server paths and the catch-all handles unknown pages", () => {
  for (const tag of Object.keys(pagePaths) as Array<keyof typeof pagePaths>) {
    assert.equal(AppRoute.print(AppRoute[tag]()), pagePaths[tag]);
    assert.equal(parse(pagePaths[tag])._tag, tag);
  }
  assert.equal(parse("/trips/")._tag, "Trips");
  assert.equal(parse("/missing")._tag, "NotFound");
  assert.equal(parse("/genie?zip=10001")._tag, "NotFound");
});
test("the router omits invalid sorts and preserves malformed run links", () => {
  assert.equal(
    AppRoute.print(parse("/trips?sort=fare&sort=distance&zip=10001")),
    "/trips?zip=10001",
  );
  for (const query of ["run=01", "run=", "run=123&run=456"]) {
    const invalid = parse("/analysis?" + query);
    assert.ok(invalid._tag === "AnalysisRuns");
    assert.notEqual(invalid.search.run, undefined);
    assert.notEqual(typeof invalid.search.run, "number");
    assert.equal(AppRoute.print(invalid), "/analysis?" + query);
  }
  const analysis = parse("/analysis?run=123");
  assert.ok(analysis._tag === "AnalysisRuns");
  assert.equal(analysis.search.run, 123);
  assert.equal(AppRoute.print(analysis), "/analysis?run=123");
  const sorted = parse("/trips?sort=fare");
  assert.equal(
    AppRoute.print(restoreScope(sorted, { zip: "10001" }, true)),
    "/trips?zip=10001&sort=fare",
  );
  assert.equal(
    AppRoute.print(restoreScope(sorted, { zip: "10001" }, false)),
    "/trips?zip=10001",
  );
});
test("malformed Explore filters leave the warehouse query disabled", () => {
  assert.deepEqual(appliedFilters(parse("/trips")), Option.some({}));
  for (const query of [
    "from=2016-02-01&to=2016-01-01",
    "from=2016-02-30",
    "zip=invalid",
    "zip=10001&zip=10002",
  ])
    assert.deepEqual(appliedFilters(parse("/trips?" + query)), Option.none());
});

test("trip links prefer warehouse rules to a conflicting local preview", () => {
  const refine = JSON.stringify({
    match: "all",
    filters: [],
    sorts: [{ field: "duration", direction: "asc" }],
  });
  const route = parse(
    "/trips?" + new URLSearchParams({ preview: "broken", refine }),
  );
  assert.ok(route._tag === "Trips");
  assert.deepEqual(tripSettings(route), Option.some({ refine }));
  assert.equal(AppRoute.print(restoreScope(route, {}, false)), "/trips");
});
