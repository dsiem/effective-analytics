import assert from "node:assert/strict";
import { test } from "node:test";

import { Effect, Option, Result, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Story } from "effect/ui/testing";
import type { Filters } from "@effective-analytics/taxi-contracts/filters";
import { Conversation } from "../src/features/genie/conversation";
import * as Genie from "../src/features/genie/model";
import { jsonMap } from "../src/features/hotspots/dataset";
import { Message as M } from "../src/features/hotspots/messages";
import { dataKey, frameKey } from "../src/features/hotspots/model";
import { HotspotsPage } from "../src/features/hotspots/page";
import { gpsFixture } from "./gps-fixture";

const summary = (endpoint: "pickup" | "dropoff" = "pickup") =>
  jsonMap(gpsFixture(endpoint)).summary;

function gpsStory(query = "", filters: Filters = {}) {
  return Effect.map(Story.make(HotspotsPage, { query, filters }), (gps) =>
    gps.shared(Conversation, {
      model: Genie.init(),
      mobile: false,
      filters,
      context: { page: "map", title: "Pickup hotspots" },
    }),
  );
}

test("same-query retries reject old dataset and render revisions", () =>
  Effect.gen(function* () {
    const gps = yield* gpsStory();
    const previous = gps.model;
    gps.send(M.ClickedRetry());
    for (const message of [
      M.LoadedGps({
        key: dataKey("", "pickup", previous.revision),
        result: Result.succeed(summary()),
      }),
      M.GpsReady({
        key: frameKey("", "pickup", null, previous.revision),
        error: "",
      }),
    ]) {
      gps.send(message);
      assert.ok(AsyncResult.isInitial(gps.model.activity));
      assert.equal(gps.model.renderedKey, "");
      assert.equal(gps.model.mapError, "");
    }
  }).pipe(Effect.scoped, Effect.runSync));

test("stale endpoint, filter and render responses cannot replace the active GPS map", () =>
  Effect.gen(function* () {
    const query = "from=2016-01-10";
    const gps = yield* gpsStory(query, { from: "2016-01-10" });
    gps.send(M.SelectedEndpoint({ endpoint: "dropoff" }));
    const dropoff = gps.model;
    assert.equal(dropoff.endpoint, "dropoff");
    gps.send(M.SelectedEndpoint({ endpoint: "pickup" }));
    const activity = summary();
    gps.send(
      M.LoadedGps({
        key: dataKey(query, "pickup", gps.model.revision),
        result: Result.succeed(activity),
      }),
    );
    assert.deepEqual(
      AsyncResult.value(gps.model.activity),
      Option.some(activity),
    );
    for (const message of [
      M.LoadedGps({
        key: dataKey(query, "dropoff", dropoff.revision),
        result: Result.succeed(summary("dropoff")),
      }),
      M.LoadedGps({
        key: dataKey("", "pickup", 0),
        result: Result.fail("Old filter failed"),
      }),
      M.GpsReady({
        key: frameKey(query, "dropoff", null, dropoff.revision),
        error: "Old renderer failed",
      }),
    ]) {
      gps.send(message);
      assert.deepEqual(
        AsyncResult.value(gps.model.activity),
        Option.some(activity),
      );
      assert.equal(gps.model.mapError, "");
      assert.equal(gps.model.renderedKey, "");
    }
  }).pipe(Effect.scoped, Effect.runSync));

test("selection and Genie use the same GPS endpoint, counts and area without copying all geometry", () =>
  Effect.gen(function* () {
    const filters = { zip: "10001" };
    const gps = yield* gpsStory("zip=10001", filters);
    const activity = summary("dropoff");
    gps.send(M.SelectedEndpoint({ endpoint: "dropoff" }));
    const key = dataKey(gps.model.query, "dropoff", gps.model.revision);
    const cell = activity.cells[0];
    assert.ok(cell);
    gps
      .send(M.LoadedGps({ key, result: Result.succeed(activity) }))
      .send(M.GpsSelect({ key, id: cell.id }));
    const report = Schema.decodeUnknownSync(Genie.Displayed)(
      gps.current.reports.conversation,
    );
    assert.deepEqual(report.filters, filters);
    assert.equal(report.context.title, "Drop-off hotspots");
    const data = JSON.parse(report.context.data ?? "{}");
    assert.deepEqual(data.query.filters, filters);
    assert.equal(data.endpoint, "dropoff");
    assert.equal(data.resolution, 10);
    assert.equal(data.locatedTrips, 80);
    assert.equal(data.selectedArea.trips, 60);
    assert.equal(data.selectedArea.id, cell.id);
    assert.equal(data.selectedArea.boundary, undefined);
    gps.send(M.GpsSelect({ key, id: null }));
    const cleared = Schema.decodeUnknownSync(Genie.Displayed)(
      gps.current.reports.conversation,
    );
    assert.equal(JSON.parse(cleared.context.data ?? "{}").selectedArea, null);
  }).pipe(Effect.scoped, Effect.runSync));

test("returning to earlier filters discards copied GPS events from their previous request", () =>
  Effect.gen(function* () {
    const gps = yield* gpsStory("zip=10001", { zip: "10001" });
    const oldKey = dataKey(
      gps.model.query,
      gps.model.endpoint,
      gps.model.revision,
    );
    for (const zip of ["10002", "10001"]) {
      const query = "zip=" + zip;
      gps.props({ query, filters: { zip } });
    }
    const activity = summary();
    gps.send(
      M.LoadedGps({
        key: dataKey(gps.model.query, gps.model.endpoint, gps.model.revision),
        result: Result.succeed(activity),
      }),
    );
    const cell = activity.cells[0];
    assert.ok(cell);
    gps.send(M.GpsSelect({ key: oldKey, id: cell.id }));
    assert.ok(Option.isNone(gps.model.selected));
    gps.send(M.LoadedGps({ key: oldKey, result: Result.fail("Old request") }));
    assert.deepEqual(
      AsyncResult.value(gps.model.activity),
      Option.some(activity),
    );
  }).pipe(Effect.scoped, Effect.runSync));

test("an obsolete map event leaves the reported Genie context intact", () =>
  Effect.gen(function* () {
    const root = yield* gpsStory();
    const activity = summary();
    root.send(
      M.LoadedGps({
        key: dataKey("", "pickup", 0),
        result: Result.succeed(activity),
      }),
    );
    const before = root.current.reports;
    root.send(
      M.LoadedGps({
        key: dataKey("", "pickup", 1),
        result: Result.fail("Old request"),
      }),
    );
    root.send(M.GpsReady({ key: frameKey("", "pickup", null, 0), error: "" }));
    assert.deepEqual(root.current.reports, before);
    const cell = activity.cells[0];
    assert.ok(cell);
    root.send(M.GpsSelect({ key: dataKey("", "pickup", 0), id: cell.id }));
    const report = Schema.decodeUnknownSync(Genie.Displayed)(
      root.current.reports.conversation,
    );
    assert.deepEqual(report.filters, {});
    assert.equal(report.context.page, "map");
    assert.equal(
      JSON.parse(report.context.data ?? "{}").selectedCellId,
      cell.id,
    );
  }).pipe(Effect.scoped, Effect.runSync));
