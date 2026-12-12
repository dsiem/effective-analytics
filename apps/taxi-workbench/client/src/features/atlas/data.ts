import { Schema } from "effect";

const Point = Schema.Tuple([Schema.Finite, Schema.Finite]);
const Zone = Schema.Struct({
  i: Schema.Int,
  n: Schema.String,
  c: Point,
  p: Schema.Array(Schema.Array(Schema.Array(Point))),
  d: Schema.Array(Schema.Int),
});
const Route = Schema.Tuple([
  Schema.Int,
  Schema.Int,
  Schema.Natural,
  Schema.Finite,
  Schema.Natural,
]);

export const Snapshot = Schema.Struct({
  originIds: Schema.NonEmptyArray(Schema.Int),
  hoursPerPeriod: Schema.Int.check(Schema.isGreaterThan(0)),
  initialPeriod: Schema.Natural,
  minimumTrips: Schema.Int.check(Schema.isGreaterThan(0)),
  zones: Schema.Array(Zone),
  routes: Schema.Array(Route),
}).check(
  Schema.makeFilter(
    ({
      originIds,
      hoursPerPeriod,
      initialPeriod,
      minimumTrips,
      zones,
      routes,
    }) => {
      const periods = 24 / hoursPerPeriod;
      if (!Number.isInteger(periods) || initialPeriod >= periods)
        return "Atlas period definitions must cover one day.";
      const byId = new Map(zones.map((zone) => [zone.i, zone]));
      if (
        byId.size !== zones.length ||
        new Set(originIds).size !== originIds.length ||
        originIds.some((id) => !byId.has(id)) ||
        zones.some((zone) => zone.d.length !== periods)
      )
        return "Atlas zones and origins must have unique IDs and complete balances.";
      const origins = new Set(originIds);
      const keys = new Set<string>();
      for (const [origin, destination, period, minutes, trips] of routes) {
        const key = `${origin}/${period}/${destination}`;
        if (
          !origins.has(origin) ||
          !byId.has(destination) ||
          origin === destination ||
          period >= periods ||
          minutes < 0 ||
          trips < minimumTrips ||
          keys.has(key)
        )
          return "Atlas routes must reference known zones and unique published periods.";
        keys.add(key);
      }
      return undefined;
    },
  ),
);

export type Snapshot = typeof Snapshot.Type;
export type Point = typeof Point.Type;
export type Zone = typeof Zone.Type;
export type Link = {
  readonly zone: Zone;
  readonly minutes: number;
  readonly trips: number;
};
export const modes = ["Taxi tides", "Elastic city", "Rivers of light"] as const;
export const Mode = Schema.Literals(modes);
export type Mode = typeof Mode.Type;

type Origin = {
  readonly zone: Zone;
  readonly destinations: readonly Zone[];
  readonly periods: ReadonlyMap<number, ReadonlyMap<number, Link>>;
};

function buildIndex(snapshot: Snapshot) {
  const byId = new Map(snapshot.zones.map((zone) => [zone.i, zone]));
  const origins = new Map(
    snapshot.originIds.map((id) => [
      id,
      {
        zone: byId.get(id)!,
        destinations: new Map<number, Zone>(),
        periods: new Map<number, Map<number, Link>>(),
      },
    ]),
  );
  for (const [origin, destination, period, minutes, trips] of snapshot.routes) {
    const group = origins.get(origin)!;
    const zone = byId.get(destination)!;
    let links = group.periods.get(period);
    if (!links) {
      links = new Map();
      group.periods.set(period, links);
    }
    group.destinations.set(destination, zone);
    links.set(destination, { zone, minutes, trips });
  }
  const indexed: ReadonlyMap<number, Origin> = new Map(
    Array.from(origins, ([id, group]) => [
      id,
      {
        zone: group.zone,
        destinations: [...group.destinations.values()].sort((a, b) =>
          a.n.localeCompare(b.n),
        ),
        periods: group.periods,
      },
    ]),
  );
  return {
    zones: snapshot.zones,
    origins: indexed,
    defaultOrigin: indexed.get(snapshot.originIds[0])!,
    hoursPerPeriod: snapshot.hoursPerPeriod,
    initialPeriod: snapshot.initialPeriod,
    minimumTrips: snapshot.minimumTrips,
    lastPeriod: 24 / snapshot.hoursPerPeriod - 1,
  };
}

export type Atlas = ReturnType<typeof buildIndex>;

const indices = new WeakMap<Snapshot, Atlas>();
export function atlasIndex(snapshot: Snapshot) {
  const existing = indices.get(snapshot);
  if (existing) return existing;
  const indexed = buildIndex(snapshot);
  indices.set(snapshot, indexed);
  return indexed;
}

export function selection(
  atlas: Atlas,
  originId: number | null,
  destinationId: number | null,
) {
  const origin =
    atlas.origins.get(originId ?? atlas.defaultOrigin.zone.i) ??
    atlas.defaultOrigin;
  const destination =
    origin.destinations.find((zone) => zone.i === destinationId) ??
    origin.destinations.find((zone) => zone.i === 132) ??
    origin.destinations.find((zone) => zone.i === 161) ??
    origin.destinations[0] ??
    null;
  return { origin, destination };
}

export function timeInterval(atlas: Atlas, period: number) {
  const time = (index: number) =>
    String((index * atlas.hoursPerPeriod) % 24).padStart(2, "0") + ":00";
  return time(period) + "–" + time(period + 1);
}
