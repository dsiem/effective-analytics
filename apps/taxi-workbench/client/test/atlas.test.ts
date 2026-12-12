import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Schema } from "effect";
import { Snapshot, atlasIndex, selection } from "../src/features/atlas/data";
import { tideBounds, tideProjection } from "../src/features/atlas/projection";
import { sceneFor } from "../src/features/atlas/scene";

const decode = Schema.decodeUnknownSync(Snapshot);
const snapshot = decode(
  JSON.parse(
    readFileSync(
      new URL("../src/features/atlas/atlas.json", import.meta.url),
      "utf8",
    ),
  ),
);

test("a sparse atlas selects an available destination and supports origins with no routes", () => {
  const sparse = atlasIndex(
    decode({ ...snapshot, routes: [[161, 186, 5, 15, 30]] }),
  );
  const { origin, destination } = selection(sparse, 161, 132);
  assert.equal(destination?.i, 186);
  assert.equal(origin.periods.get(5)?.get(186)?.minutes, 15);
  for (const mode of [
    "Taxi tides",
    "Elastic city",
    "Rivers of light",
  ] as const) {
    const scene = sceneFor(
      sparse,
      { mode, originId: 132, destinationId: null, period: 5, playing: false },
      5,
    );
    assert.equal(scene.origin.i, 132);
    if (scene.mode !== "Taxi tides") {
      assert.equal(scene.destination, null);
      assert.deepEqual(scene.links, []);
    }
  }
});

test("atlas validation rejects broken identity, references, periods, and route thresholds", () => {
  const [origin, destination, period, minutes, trips] = snapshot.routes[0]!;
  assert.throws(() => decode({ ...snapshot, originIds: [origin, origin] }));
  for (const route of [
    [origin, -1, period, minutes, trips],
    [origin, destination, 24, minutes, trips],
    [origin, destination, period, minutes, snapshot.minimumTrips - 1],
  ])
    assert.throws(() => decode({ ...snapshot, routes: [route] }));
  assert.throws(() =>
    decode({ ...snapshot, routes: [snapshot.routes[0], snapshot.routes[0]] }),
  );
  assert.throws(() =>
    decode({
      ...snapshot,
      zones: [{ ...snapshot.zones[0], d: [] }, ...snapshot.zones.slice(1)],
    }),
  );
});

test("the airport camera fits visible bases and the highest roofs at desktop and mobile sizes", () => {
  const bounds = tideBounds(snapshot.zones);
  for (const [width, height] of [
    [1000, 400],
    [368, 400],
  ] as const) {
    const { project, heightPerTrip } = tideProjection(
      width,
      height,
      true,
      bounds,
    );
    for (const zone of snapshot.zones) {
      const highest = Math.max(...zone.d.map(Math.abs)) * heightPerTrip;
      for (const point of zone.p.flat(2)) {
        const [, y] = project(point);
        assert.ok(y <= height && y - highest >= 0, zone.n);
      }
    }
  }
});
