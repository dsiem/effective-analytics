import { expect } from "@playwright/test";
import type { TripCommentInput } from "@effective-analytics/taxi-contracts/trip-comments";
import {
  historicalTrip,
  trip,
  enrichedTrip,
  author,
  makeComment,
  test,
} from "./trip-comment-fixture";

test("a comment can be posted without trip details and retried with the same snapshot", async ({
  page,
}) => {
  let attempts = 0;
  await page.route("**/api/trip-details?**", (route) => {
    attempts += 1;
    return attempts === 1
      ? route.fulfill({
          status: 503,
          json: {
            error: {
              code: "warehouse_unavailable",
              message: "The warehouse is unavailable.",
            },
          },
        })
      : route.fulfill({ json: enrichedTrip });
  });
  const posts: TripCommentInput[] = [];
  await page.route("**/api/trip-comments**", (route) => {
    if (route.request().method() === "POST") {
      const input: TripCommentInput = route.request().postDataJSON();
      posts.push(input);
      return posts.length === 1
        ? route.fulfill({
            status: 503,
            json: {
              error: {
                code: "lakebase_unavailable",
                message: "Lakebase is unavailable.",
              },
            },
          })
        : route.fulfill({
            json: { ...input, author, created_at: "2026-11-14T10:00:00Z" },
          });
    }
    return route.fulfill({
      json: { rows: [makeComment("Check the fare")], nextCursor: null },
    });
  });
  await page.goto("/trips");
  await page
    .getByRole("button", { name: /^Details and comments for trip/ })
    .first()
    .click();
  const panel = page.getByRole("dialog", { name: "Record details" });
  await expect(
    panel.getByText("Check the fare", { exact: true }),
  ).toBeVisible();
  await expect(panel.getByRole("alert")).toHaveText(
    "The warehouse is unavailable.",
  );
  const draft = panel.getByRole("textbox", { name: "Add a comment" });
  await draft.fill("Confirm the source");
  const post = panel.getByRole("button", { name: "Post comment" });
  await expect(post).toBeEnabled();
  await post.click();
  await expect(
    panel.getByText("Lakebase is unavailable.", { exact: false }),
  ).toBeVisible();
  expect(posts[0]).toMatchObject({
    trip: historicalTrip,
    body: "Confirm the source",
  });
  expect(posts[0]?.trip.details).toBeUndefined();
  await panel
    .getByRole("button", { name: "Retry loading trip details" })
    .click();
  await expect(panel.getByText("$22.30", { exact: true })).toBeVisible();
  await expect(draft).toHaveValue("Confirm the source");
  await post.click();
  await expect(
    panel.getByText("Comment posted", { exact: true }),
  ).toBeVisible();
  expect(posts).toEqual([posts[0], posts[0]]);
  expect(attempts).toBe(2);
});

test("loading older comments retries the same continuation request", async ({
  page,
}) => {
  const recent = makeComment("Recent comment");
  const older = makeComment("Older comment");
  const cursor = { id: recent.id, createdAt: "2026-11-14T10:00:00.000000Z" };
  const requests: { tripId: string | null; cursor: unknown }[] = [];
  await page.route("**/api/trip-comments**", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const continuation = query.get("cursor");
    if (continuation === null)
      return route.fulfill({ json: { rows: [recent], nextCursor: cursor } });
    requests.push({
      tripId: query.get("tripId"),
      cursor: JSON.parse(continuation),
    });
    if (requests.length === 1)
      return route.fulfill({
        status: 503,
        json: {
          error: {
            code: "lakebase_unavailable",
            message: "Try loading older comments again.",
          },
        },
      });
    return route.fulfill({ json: { rows: [older], nextCursor: null } });
  });
  await page.goto("/trips");
  await page
    .getByRole("button", { name: /^Details and comments for trip/ })
    .first()
    .click();
  const panel = page.getByRole("dialog", { name: "Record details" });
  await panel.getByRole("button", { name: "Load older comments" }).click();
  await expect(
    panel.getByText("Recent comment", { exact: true }),
  ).toBeVisible();
  await expect(panel.getByRole("alert")).toHaveText(
    "Try loading older comments again.",
  );
  await expect(panel.getByText("Older comment", { exact: true })).toHaveCount(
    0,
  );
  await panel.getByRole("button", { name: "Retry loading comments" }).click();
  await expect(panel.getByText("Older comment", { exact: true })).toBeVisible();
  expect(requests).toEqual([
    { tripId: trip.trip_id, cursor },
    { tripId: trip.trip_id, cursor },
  ]);
});

test("a posted comment survives stale and failed reads until a fresh first page replaces it", async ({
  page,
}) => {
  const recent = makeComment("Read from the earlier first page");
  const older = makeComment("Read from the continuation");
  const cursor = { id: recent.id, createdAt: "2026-11-14T10:00:00.000000Z" };
  let firstPages = 0;
  let olderPages = 0;
  let finishOldRead = () => {};
  const oldRead = new Promise<void>((resolve) => {
    finishOldRead = resolve;
  });
  await page.route("**/api/trip-comments**", async (route) => {
    if (route.request().method() === "POST") {
      const input: TripCommentInput = route.request().postDataJSON();
      return route.fulfill({
        json: { ...input, author, created_at: "2026-11-14T10:30:00Z" },
      });
    }
    if (new URL(route.request().url()).searchParams.has("cursor")) {
      if (++olderPages === 1)
        return route.fulfill({
          status: 503,
          json: {
            error: {
              code: "lakebase_unavailable",
              message: "Try loading older comments again.",
            },
          },
        });
      return route.fulfill({ json: { rows: [older], nextCursor: null } });
    }
    if (++firstPages === 1) {
      await oldRead;
      return route.fulfill({
        json: { rows: [recent], nextCursor: cursor },
      });
    }
    return route.fulfill({ json: { rows: [], nextCursor: null } });
  });
  await page.goto("/trips");
  const inspect = page
    .getByRole("button", {
      name: /^Details and comments for trip/,
    })
    .first();
  await inspect.click();
  await expect.poll(() => firstPages).toBe(1);
  const panel = page.getByRole("dialog", { name: "Record details" });
  const body = "A comment later removed on the server";
  const posted = panel.getByText(body, { exact: true });
  await panel.getByRole("textbox", { name: "Add a comment" }).fill(body);
  await panel
    .getByRole("button", { name: "Post comment", exact: true })
    .click();
  await expect(
    panel.getByText("Comment posted", { exact: true }),
  ).toBeVisible();
  await expect(posted).toHaveCount(0);
  finishOldRead();
  await expect(panel.getByText(recent.body, { exact: true })).toBeVisible();
  await expect(posted).toBeVisible();
  await panel.getByRole("button", { name: "Load older comments" }).click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Try loading older comments again.",
  );
  await expect(posted).toBeVisible();
  await panel.getByRole("button", { name: "Retry loading comments" }).click();
  await expect(panel.getByText(older.body, { exact: true })).toBeVisible();
  await expect(posted).toBeVisible();
  await page.keyboard.press("Escape");
  await inspect.click();
  await expect(
    panel.getByText("Add the first comment.", { exact: true }),
  ).toBeVisible();
  await expect(posted).toHaveCount(0);
});
