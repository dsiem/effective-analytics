import { randomUUID } from "node:crypto";
import { test as base } from "@playwright/test";
import {
  tripDetails,
  tripPreviewResponse,
  tripSummaryFor,
} from "../trip-fixture";
import type { TripComment } from "@effective-analytics/taxi-contracts/trip-comments";
import type {
  Trip,
  TripSnapshot,
} from "@effective-analytics/taxi-contracts/trips";

export const historicalTrip: TripSnapshot = {
  trip_id: "7b2c6ab2-6f7d-4f8a-a05f-d07e4eb84a19",
  pickup_at: "2016-01-20 09:42:00",
  dropoff_at: "2016-01-20 09:56:00",
  pickup_zip: "10001",
  dropoff_zip: "10019",
  distance: 3.2,
  fare: 18.5,
  duration: 14,
};
export const trip: Trip = { ...historicalTrip, details: tripDetails };
export const otherTrip = { ...trip, trip_id: randomUUID() };
export const enrichedTrip: Trip = {
  ...trip,
  details: {
    source_file: "yellow_tripdata_2016-01.csv.gz",
    vendor_id: 2,
    passenger_count: 1,
    rate_code_id: 1,
    store_and_fwd_flag: "N",
    payment_type: 2,
    pickup_location: { latitude: 40.75, longitude: -73.99 },
    dropoff_location: { latitude: 40.76, longitude: -73.98 },
    tip_amount: 0,
    tolls_amount: 2.5,
    extra: 0.5,
    mta_tax: 0.5,
    improvement_surcharge: 0.3,
    total_amount: 22.3,
  },
};
export const author = { name: "Avery Morgan", email: "avery@example.test" };
export const makeComment = (body: string): TripComment => ({
  id: randomUUID(),
  trip: historicalTrip,
  body,
  author,
  created_at: "2026-11-14T10:00:00Z",
});

export const test = base.extend({
  page: async ({ page }, use) => {
    await page.route("**/api/metadata", (route) =>
      route.fulfill({
        json: { from: "2016-01-01", to: "2016-02-29", trips: 2 },
      }),
    );
    await page.route("**/api/me", (route) => route.fulfill({ json: author }));
    await page.route("**/api/trips**", (route) =>
      route.fulfill(
        tripPreviewResponse([tripSummaryFor(trip), tripSummaryFor(otherTrip)]),
      ),
    );
    await page.route("**/api/trip-details?**", (route) => {
      const tripId = new URL(route.request().url()).searchParams.get("tripId");
      return route.fulfill({
        json: tripId === otherTrip.trip_id ? otherTrip : trip,
      });
    });
    await page.route("**/api/trip-comment-counts**", (route) =>
      route.fulfill({ json: { [trip.trip_id]: 0, [otherTrip.trip_id]: 0 } }),
    );
    await use(page);
  },
});
