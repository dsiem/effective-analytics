import type { DatasetMetadata } from "@effective-analytics/taxi-contracts/dataset";
import type { Filters } from "@effective-analytics/taxi-contracts/filters";
import type {
  GpsCell,
  GpsEndpoint,
  HotspotMap,
} from "@effective-analytics/taxi-contracts/map-dataset";
import {
  bandIndex,
  type Pattern,
} from "@effective-analytics/taxi-contracts/patterns";
import type { Overview } from "@effective-analytics/taxi-contracts/overview";
import type {
  RouteReliabilityReport,
  RouteReliabilityRunDetails,
} from "@effective-analytics/taxi-contracts/route-reliability";
import type { Trip } from "@effective-analytics/taxi-contracts/trips";

const locations = [
  { zip: "10001", longitude: -73.9915, latitude: 40.7501 },
  { zip: "10019", longitude: -73.9853, latitude: 40.7658 },
  { zip: "10003", longitude: -73.9898, latitude: 40.7315 },
  { zip: "11201", longitude: -73.9904, latitude: 40.6943 },
];
const routes = [...locations.slice(1), ...locations.slice(0, 1)];
const queriedAt = "2016-01-18T12:00:00Z";
const pad = (n: number) => String(n).padStart(2, "0");
const days = Array.from({ length: 14 }, (_, day) => `2016-01-${pad(day + 4)}`);

export const trips: readonly Trip[] = days.flatMap((day, dayIndex) =>
  locations.flatMap((pickup, index) => {
    const dropoff = routes[index] ?? pickup;
    return Array.from(
      { length: 2 + ((dayIndex + index * 2) % 5) },
      (_, ride) => {
        const hour = pad(7 + index * 3 + ride);
        const duration = 10 + ((dayIndex + index + ride * 3) % 14);
        const fare = 7 + index * 3 + (ride % 4) + (dayIndex % 3) / 2;
        return {
          trip_id: `sample-${day}-${index}-${ride}`,
          pickup_at: `${day} ${hour}:00:00`,
          dropoff_at: `${day} ${hour}:${pad(duration)}:00`,
          pickup_zip: pickup.zip,
          dropoff_zip: dropoff.zip,
          distance: (12 + index * 11 + ride * 3) / 10,
          fare,
          duration,
          details: {
            source_file: "synthetic-taxi-trips.csv",
            vendor_id: 2,
            passenger_count: 1 + (ride % 3),
            rate_code_id: 1,
            store_and_fwd_flag: "N",
            payment_type: 1,
            pickup_location: pickup,
            dropoff_location: dropoff,
            tip_amount: 2,
            tolls_amount: 0,
            extra: 0.5,
            mta_tax: 0.5,
            improvement_surcharge: 0.3,
            total_amount: fare + 3.3,
          },
        };
      },
    );
  }),
);

export const metadata = {
  from: "2016-01-04",
  to: "2016-01-17",
  trips: trips.length,
} satisfies typeof DatasetMetadata.Encoded;

export const matchingTrips = ({ from, to, zip }: Filters) =>
  trips.filter((trip) => {
    const day = trip.pickup_at.slice(0, 10);
    return (
      (!from || day >= from) &&
      (!to || day <= to) &&
      (!zip || trip.pickup_zip === zip)
    );
  });

const revenue = (rows: readonly Trip[]) =>
  rows.reduce((total, trip) => total + trip.fare, 0);
const mean = (total: number, count: number) => (count ? total / count : 0);
const avgFare = (rows: readonly Trip[]) => mean(revenue(rows), rows.length);
const avgDistance = (rows: readonly Trip[]) =>
  mean(
    rows.reduce((total, trip) => total + trip.distance, 0),
    rows.length,
  );

export function patterns(rows: readonly Trip[]): Pattern[] {
  const groups = new Map<string, Pattern>();
  for (const { distance, fare, duration } of rows) {
    const distanceBand = bandIndex("distance", distance);
    const fareBand = bandIndex("fare", fare);
    const durationBand = bandIndex("duration", duration);
    const key = [distanceBand, fareBand, durationBand].join("-");
    const previous = groups.get(key);
    groups.set(key, {
      distanceBand,
      fareBand,
      durationBand,
      trips: (previous?.trips ?? 0) + 1,
      revenue: (previous?.revenue ?? 0) + fare,
      miles: (previous?.miles ?? 0) + distance,
      minutes: (previous?.minutes ?? 0) + duration,
    });
  }
  return [...groups.values()];
}

export function overview(rows: readonly Trip[]): Overview {
  return {
    queriedAt,
    summary: {
      trips: rows.length,
      revenue: revenue(rows),
      avg_fare: avgFare(rows),
      avg_distance: avgDistance(rows),
      avg_duration: mean(
        rows.reduce((total, trip) => total + trip.duration, 0),
        rows.length,
      ),
    },
    daily: days.flatMap((day) => {
      const daily = rows.filter((trip) => trip.pickup_at.startsWith(day));
      return daily.length
        ? [{ day, trips: daily.length, revenue: revenue(daily) }]
        : [];
    }),
    hourly: Array.from({ length: 24 }, (_, hour) => {
      const hourly = rows.filter(
        (trip) => Number(trip.pickup_at.slice(11, 13)) === hour,
      );
      return { hour, trips: hourly.length, avg_fare: avgFare(hourly) };
    }),
    zones: locations
      .flatMap(({ zip }) => {
        const zone = rows.filter((trip) => trip.pickup_zip === zip);
        return zone.length
          ? [
              {
                zip,
                trips: zone.length,
                revenue: revenue(zone),
                avg_fare: avgFare(zone),
              },
            ]
          : [];
      })
      .sort((a, b) => b.trips - a.trips),
  };
}

export function hotspots(
  rows: readonly Trip[],
  endpoint: GpsEndpoint,
): HotspotMap {
  const cells = locations.flatMap(({ zip, longitude, latitude }): GpsCell[] => {
    const local = rows.filter((trip) => trip[`${endpoint}_zip`] === zip);
    if (!local.length) return [];
    const ring: [number, number][] = Array.from({ length: 6 }, (_, index) => {
      const angle = (index * Math.PI) / 3;
      return [
        longitude + Math.cos(angle) * 0.0015,
        latitude + Math.sin(angle) * 0.0012,
      ];
    });
    const [first] = ring;
    if (first) ring.push(first);
    return [
      {
        id: `sample-${zip}`,
        zip,
        longitude,
        latitude,
        boundary: { type: "Polygon", coordinates: [ring] },
        trips: local.length,
        avg_fare: avgFare(local),
        avg_distance: avgDistance(local),
      },
    ];
  });
  return {
    queriedAt,
    endpoint,
    matchingTrips: rows.length,
    locatedTrips: rows.length,
    shownTrips: rows.length,
    totalCells: cells.length,
    truncated: false,
    cells,
  };
}

export const run = {
  id: 1,
  state: "succeeded",
  startedAt: null,
  endedAt: null,
  requestedBy: "Sample report",
  input: {
    baselineWeek: "2016-01-04",
    comparisonWeek: "2016-01-11",
    minimumTrips: 8,
  },
  reason: null,
} satisfies typeof RouteReliabilityRunDetails.Encoded;

export const report = {
  input: run.input,
  rows: [
    {
      pickupZip: "10001",
      dropoffZip: "10019",
      timeBand: "morning",
      baselineCount: 22,
      comparisonCount: 25,
      baselineP90Minutes: 17,
      comparisonP90Minutes: 21,
    },
    {
      pickupZip: "10019",
      dropoffZip: "10003",
      timeBand: "morning",
      baselineCount: 24,
      comparisonCount: 20,
      baselineP90Minutes: 22,
      comparisonP90Minutes: 19,
    },
  ],
} satisfies typeof RouteReliabilityReport.Encoded;
