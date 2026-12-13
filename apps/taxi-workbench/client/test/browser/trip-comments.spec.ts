import { expectUncovered, fitsViewport } from "./layout";
import { expect } from "@playwright/test";
import { tripPreviewResponse, tripSummaryFor } from "../trip-fixture";
import type {
  TripComment,
  TripCommentInput,
} from "@effective-analytics/taxi-contracts/trip-comments";
import {
  trip,
  otherTrip,
  enrichedTrip,
  author,
  makeComment,
  test,
} from "./trip-comment-fixture";

for (const width of [1440, 360]) {
  test(`compact inspector keeps the summary and comments together at ${width}px @webkit`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 740 });
    await page.route("**/api/trips**", (route) =>
      route.fulfill(tripPreviewResponse([tripSummaryFor(enrichedTrip)])),
    );
    await page.route("**/api/trip-details?**", (route) =>
      route.fulfill({ json: enrichedTrip }),
    );
    await page.route("**/api/trip-comments**", (route) =>
      route.fulfill({
        json: {
          rows: [makeComment("Compare this fare with nearby trips.")],
          nextCursor: null,
        },
      }),
    );
    await page.goto("/trips");
    await page
      .getByRole("button", { name: /^Details and comments for trip/ })
      .click();
    const panel = page.getByRole("dialog", {
      name: "Record details",
      exact: true,
    });
    const summary = panel.getByRole("region", { name: "Selected trip" });
    await expect(summary).toContainText("$22.30");
    await expect(summary.getByText("Cash", { exact: true })).toBeVisible();
    await expect(
      summary.getByText(trip.pickup_at, { exact: true }),
    ).toBeVisible();
    await expect(
      summary.getByText(trip.dropoff_at, { exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByRole("heading", { name: "Comments", exact: true }),
    ).toBeInViewport({ ratio: 0.95 });
    await expect(
      panel.getByText("Compare this fare with nearby trips.", { exact: true }),
    ).toBeInViewport({ ratio: 0.95 });
    const field = panel.getByRole("textbox", {
      name: "Add a comment",
      exact: true,
    });
    await expect(field).toBeInViewport({ ratio: 0.95 });
    const height = () =>
      field.evaluate((el) => el.getBoundingClientRect().height);
    const compactHeight = await height();
    const fare = panel.locator("summary").filter({ hasText: "Fare breakdown" });
    const source = panel
      .locator("summary")
      .filter({ hasText: "Source details" });
    await expect(panel.getByText("$2.50", { exact: true })).not.toBeVisible();
    await fare.focus();
    await page.keyboard.press("Enter");
    await expect(panel.getByText("$2.50", { exact: true })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(panel.getByText("$2.50", { exact: true })).not.toBeVisible();
    await expect(
      panel.getByText("yellow_tripdata_2016-01.csv.gz", { exact: true }),
    ).not.toBeVisible();
    await source.click();
    await expect(
      panel.getByText("40.75000, -73.99000", { exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByText("yellow_tripdata_2016-01.csv.gz", { exact: true }),
    ).toBeVisible();
    await field.focus();
    await expect.poll(height).toBeGreaterThan(compactHeight);
    await field.fill("Keep this investigation draft");
    await source.click();
    await expect(field).toHaveValue("Keep this investigation draft");
    await expect.poll(height).toBeGreaterThan(compactHeight);
    const expandedHeight = await height();
    await field.fill("");
    await panel
      .getByRole("heading", { name: "Record details", exact: true })
      .focus();
    await expect
      .poll(height)
      .toBeLessThan((expandedHeight + compactHeight) / 2);
    await page.keyboard.press("Escape");
    await page
      .getByRole("button", { name: /^0 comments for trip/ })
      .first()
      .click();
    await expect(
      panel.getByRole("heading", { name: "Comments", exact: true }),
    ).toBeFocused();
    await expect(
      panel.getByRole("heading", { name: "Comments", exact: true }),
    ).toBeInViewport({ ratio: 0.95 });
  });
}

for (const width of [1440, 360]) {
  test(`compact row controls open details and comments directly at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 960 });
    const countRequests: string[][] = [];
    await page.route("**/api/trip-comment-counts**", (route) => {
      countRequests.push(
        JSON.parse(
          new URL(route.request().url()).searchParams.get("tripIds") ?? "null",
        ),
      );
      return route.fulfill({
        json: { [trip.trip_id]: 53, [otherTrip.trip_id]: 0 },
      });
    });
    await page.route("**/api/trip-comments**", (route) =>
      route.fulfill({ json: { rows: [], nextCursor: null } }),
    );
    await page.goto("/trips");
    const table = page.getByRole("table", {
      name: "Matching trips",
      exact: true,
    });
    const conversation = table.getByRole("button", {
      name: /^53 comments for trip/,
    });
    await expect(conversation).toBeVisible();
    await expect(
      table.getByRole("button", { name: /^0 comments for trip/ }),
    ).toBeVisible();
    await expect(
      table.getByRole("columnheader", { name: "Discussion" }),
    ).toHaveCount(0);
    await expect(
      table.getByRole("button", { name: trip.pickup_at, exact: true }),
    ).toHaveCount(0);
    expect(countRequests).toEqual([[trip.trip_id, otherTrip.trip_id]]);
    await conversation.focus();
    await page.keyboard.press("Enter");
    const panel = page.getByRole("dialog", {
      name: "Record details",
      exact: true,
    });
    await expect(
      panel.getByRole("heading", { name: "Comments", exact: true }),
    ).toBeFocused();
    await expect(
      panel.getByRole("heading", { name: "Comments", exact: true }),
    ).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(conversation).toBeFocused();
    const details = table
      .getByRole("button", { name: /^Details and comments for trip/ })
      .first();
    await details.click();
    await expect(
      panel.getByRole("heading", { name: "Record details", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(details).toBeFocused();
    await expectUncovered(conversation);
    await expectUncovered(details);
  });
}

for (const width of [1440, 360]) {
  test(`trip comments stay attached after reload and distinguish similar records at ${width}px @webkit`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 960 });
    const stored: TripComment[] = [];
    await page.route("**/api/trip-comment-counts**", (route) =>
      route.fulfill({
        json: { [trip.trip_id]: stored.length, [otherTrip.trip_id]: 0 },
      }),
    );
    await page.route("**/api/trip-comments**", (route) => {
      if (route.request().method() === "POST") {
        const input = route.request().postDataJSON() as TripCommentInput;
        expect(input.trip).toEqual(trip);
        const saved = { ...input, author, created_at: "2026-11-14T10:00:00Z" };
        stored.push(saved);
        return route.fulfill({ json: saved });
      }
      const params = new URL(route.request().url()).searchParams;
      expect([...params.keys()]).toEqual(["tripId"]);
      const selected = params.get("tripId");
      return route.fulfill({
        json: {
          rows: stored.filter((comment) => comment.trip.trip_id === selected),
          nextCursor: null,
        },
      });
    });
    await page.goto("/trips?zip=10001");
    const inspect = page.getByRole("button", {
      name: /^Details and comments for trip/,
    });
    await inspect.first().click();
    const panel = page.getByRole("dialog", {
      name: "Record details",
      exact: true,
    });
    await expect(
      panel.getByRole("region", { name: "Selected trip" }),
    ).toContainText("$18.50");
    await expect(panel).toContainText("Know the story behind this ride?");
    await expect(
      panel.getByRole("button", { name: "Post comment", exact: true }),
    ).toBeDisabled();
    await panel
      .getByRole("textbox", { name: "Add a comment", exact: true })
      .fill("Check this fare against nearby trips.");
    await panel
      .getByRole("button", { name: "Post comment", exact: true })
      .click();
    await expect(
      panel.getByText("Check this fare against nearby trips.", { exact: true }),
    ).toBeVisible();
    await expect(panel.getByRole("status")).toHaveText("Comment posted");
    await expect(
      panel.getByRole("textbox", { name: "Add a comment" }),
    ).toHaveValue("");
    await expect(panel).toContainText(author.name);
    await fitsViewport(page);
    await page.keyboard.press("Escape");
    await expect(inspect.first()).toBeFocused();
    await expect(
      page.getByRole("button", { name: /^1 comment for trip/ }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("button", { name: /^1 comment for trip/ }),
    ).toBeVisible();
    await inspect.first().click();
    await expect(
      panel.getByText("Check this fare against nearby trips.", { exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await inspect.nth(1).click();
    await expect(panel).toContainText("$18.50");
    await expect(panel).toContainText("Know the story behind this ride?");
    await expect(
      panel.getByText("Check this fare against nearby trips.", { exact: true }),
    ).toHaveCount(0);
    expect(stored).toHaveLength(1);
  });
}
