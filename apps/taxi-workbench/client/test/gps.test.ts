import { Story } from "effect/ui/testing";
import { GpsPage } from "../src/features/gps/page";
import assert from "node:assert/strict";
import { test } from "node:test";

import { Result, Effect, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { gpsContext } from "../src/features/gps/context";
import { jsonMap } from "../src/features/gps/dataset";
import { Message as M } from "../src/features/gps/messages";
import { dataKey, frameKey, init as initGps } from "../src/features/gps/model";
import { reloadGps, updateGps } from "../src/features/gps/update";

import { Conversation } from "../src/features/genie/conversation";
import * as Genie from "../src/features/genie/model";
import { gpsFixture } from "./gps-fixture";

const summary = (endpoint: "pickup" | "dropoff" = "pickup") =>
  jsonMap(gpsFixture(endpoint)).summary;

test("same-query retries reject old dataset and render revisions", () => {
  const previous = initGps();
  const current = reloadGps(previous);
  for (const message of [
    M.LoadedGps({
      key: dataKey("", "pickup", previous.revision),
      result: Result.succeed(summary()),
    }),
    M.GpsReady({
      key: frameKey("", "pickup", null, previous.revision),
      error: "",
    }),
  ])
    assert.equal(updateGps(current, message), current);
});

test("stale endpoint, filter and render responses cannot replace the active GPS map", () => {
  const query = "from=2016-01-10";
  const dropoff = updateGps(
    initGps(query),
    M.SelectedEndpoint({ endpoint: "dropoff" }),
  );
  assert.equal(dropoff.endpoint, "dropoff");
  const pickup = updateGps(dropoff, M.SelectedEndpoint({ endpoint: "pickup" }));
  const activity = summary();
  const model = updateGps(
    pickup,
    M.LoadedGps({
      key: dataKey(query, "pickup", pickup.revision),
      result: Result.succeed(activity),
    }),
  );
  assert.deepEqual(AsyncResult.value(model.activity), Option.some(activity));

  for (const message of [
    M.LoadedGps({
      key: dataKey(query, "dropoff", dropoff.revision),
      result: Result.succeed(summary("dropoff")),
    }),
    M.LoadedGps({
      key: dataKey("", "pickup", pickup.revision),
      result: Result.fail("Old filter failed"),
    }),
    M.GpsReady({
      key: frameKey(query, "dropoff", null, dropoff.revision),
      error: "Old renderer failed",
    }),
  ]) {
    const stale = updateGps(model, message);
    assert.equal(stale, model);
  }
});

test("selection and Genie use the same GPS endpoint, counts and area without copying all geometry", () => {
  const activity = summary("dropoff");
  const model = {
    ...initGps(),
    endpoint: "dropoff" as const,
    activity: AsyncResult.success(activity),
  };
  const cell = activity.cells[0];
  assert.ok(cell);
  const key = dataKey(model.query, model.endpoint, model.revision);
  const selected = updateGps(model, M.GpsSelect({ key, id: cell.id }));
  const context = gpsContext(selected, { zip: "10001" });
  const data = JSON.parse(context.data ?? "{}");
  assert.deepEqual(data.query.filters, { zip: "10001" });
  assert.equal(data.endpoint, "dropoff");
  assert.equal(data.resolution, 10);
  assert.equal(data.locatedTrips, 80);
  assert.equal(data.selectedArea.trips, 60);
  assert.equal(data.selectedArea.id, cell.id);
  assert.equal(data.selectedArea.boundary, undefined);
  const cleared = updateGps(selected, M.GpsSelect({ key, id: null }));
  assert.ok(Option.isNone(cleared.selected));
});

test("returning to earlier filters discards copied GPS events from their previous request", () => {
  const model = initGps("zip=10001");
  const oldKey = dataKey(model.query, model.endpoint, model.revision);
  const page = Story.start(GpsPage, {
    query: model.query,
    filters: { zip: "10001" },
  });
  page.props({ query: "zip=10002", filters: { zip: "10002" } });
  page.props({ query: model.query, filters: { zip: "10001" } });
  const active = page.model;
  const activity = summary();
  const current = updateGps(
    active,
    M.LoadedGps({
      key: dataKey(active.query, active.endpoint, active.revision),
      result: Result.succeed(activity),
    }),
  );
  const cell = activity.cells[0];
  assert.ok(cell);
  assert.equal(
    updateGps(current, M.GpsSelect({ key: oldKey, id: cell.id })),
    current,
  );
  assert.equal(
    updateGps(
      current,
      M.LoadedGps({ key: oldKey, result: Result.fail("Old request") }),
    ),
    current,
  );
});

test("an obsolete map event leaves the reported Genie context intact", () =>
  Effect.gen(function* () {
    const root = yield* Story.make(GpsPage, { query: "", filters: {} });
    root.shared(Conversation, {
      model: Genie.init(),
      mobile: false,
      filters: {},
      context: { page: "map", title: "GPS pickups" },
    });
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
    assert.deepEqual(root.current.reports.conversation, {
      filters: {},
      context: gpsContext(root.model, {}),
    });
    assert.equal(
      JSON.parse(gpsContext(root.model, {}).data ?? "{}").selectedCellId,
      cell.id,
    );
  }).pipe(Effect.scoped, Effect.runPromise));
