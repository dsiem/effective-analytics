import { expect } from "@playwright/test";
import { tripPreviewResponse, tripSummaryFor } from "../trip-fixture";
import { trip, otherTrip, makeComment, test } from "./trip-comment-fixture";

test("comment counts can be retried after opening a trip while they are unavailable", async ({
  page,
}) => {
  let attempts = 0;
  await page.route("**/api/trip-comment-counts**", (route) => {
    attempts += 1;
    if (attempts > 1)
      return route.fulfill({
        json: { [trip.trip_id]: 0, [otherTrip.trip_id]: 0 },
      });
    return route.fulfill({
      status: 503,
      json: {
        error: {
          code: "lakebase_unavailable",
          message: "Comments are temporarily unavailable.",
        },
      },
    });
  });
  await page.route("**/api/trip-comments**", (route) =>
    route.fulfill({ json: { rows: [], nextCursor: null } }),
  );
  await page.goto("/trips");
  const unknown = page
    .getByRole("button", { name: /^Comment count unavailable for trip/ })
    .first();
  await expect(unknown).toHaveText("–");
  await unknown.click();
  await expect(
    page.getByRole("dialog", { name: "Record details" }),
  ).toContainText("Know the story behind this ride?");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /^0 comments for trip/ }),
  ).toHaveCount(2);
});

test("denied comment access leaves trip records, details and navigation usable", async ({
  page,
}) => {
  const message = "The trip is in view. The comments are under lock.";
  const denied = {
    status: 403,
    json: { error: { code: "permission_denied", message } },
  };
  await page.route("**/api/trip-comment-counts**", (route) =>
    route.fulfill(denied),
  );
  await page.route("**/api/trip-comments**", (route) => route.fulfill(denied));
  await page.route("**/api/analysis-runs", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/trips");
  const table = page.getByRole("table", { name: "Matching trips" });
  await expect(
    table.getByRole("cell", { name: "10001 → 10019" }).first(),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText(
    "The trip is in view. The comments are under lock.",
  );
  await expect(
    page.getByRole("alert").locator('svg[aria-hidden="true"]'),
  ).toBeVisible();
  await table
    .getByRole("button", { name: /^Details and comments for trip/ })
    .first()
    .click();
  const details = page.getByRole("dialog", { name: "Record details" });
  await expect(
    details.getByRole("region", { name: "Selected trip" }),
  ).toContainText(trip.pickup_at);
  await expect(details.getByRole("alert")).toHaveText(
    "The trip is in view. The comments are under lock.",
  );
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Analysis runs", exact: true }).click();
  await expect(
    page.getByText("No runs yet. Start a new run to compare two weeks."),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("losing access hides earlier comments until the first page is authorized again", async ({
  page,
}) => {
  const recent = makeComment("Previously visible comment");
  const restored = makeComment("Newly authorized comment");
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reads = 0;
  await page.route("**/api/trip-comments**", async (route) => {
    if (new URL(route.request().url()).searchParams.has("cursor")) {
      return route.fulfill({
        status: 403,
        json: {
          error: {
            code: "permission_denied",
            message: "Comment access changed.",
          },
        },
      });
    }
    if (++reads === 1)
      return route.fulfill({
        json: {
          rows: [recent],
          nextCursor: {
            id: recent.id,
            createdAt: "2026-11-14T10:00:00.000000Z",
          },
        },
      });
    await pending;
    return route.fulfill({ json: { rows: [restored], nextCursor: null } });
  });
  await page.goto("/trips");
  await page
    .getByRole("button", { name: /^Details and comments for trip/ })
    .first()
    .click();
  const panel = page.getByRole("dialog", { name: "Record details" });
  const previous = panel.getByText(recent.body, { exact: true });
  await expect(previous).toBeVisible();
  await panel.getByRole("button", { name: "Load older comments" }).click();
  await expect(panel.getByRole("alert")).toHaveText("Comment access changed.");
  await expect(previous).toHaveCount(0);
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => reads).toBe(2);
  await expect(previous).toHaveCount(0);
  release();
  await expect(panel.getByText(restored.body, { exact: true })).toBeVisible();
  await expect(previous).toHaveCount(0);
});

test("scrolling after a count denial leaves the table steady until manual retry", async ({
  page,
}) => {
  const rows = Array.from({ length: 80 }, (_, index) => ({
    ...tripSummaryFor(trip),
    trip_id: `row-${index}`,
    pickup_zip: String(10000 + index),
  }));
  await page.route("**/api/trips**", (route) =>
    route.fulfill(tripPreviewResponse(rows)),
  );
  const requests: string[][] = [];
  await page.route("**/api/trip-comment-counts**", (route) => {
    const ids: string[] = JSON.parse(
      new URL(route.request().url()).searchParams.get("tripIds") ?? "[]",
    );
    requests.push(ids);
    return requests.length === 1
      ? route.fulfill({
          status: 403,
          json: {
            error: {
              code: "permission_denied",
              message: "Comments are under lock.",
            },
          },
        })
      : route.fulfill({ json: Object.fromEntries(ids.map((id) => [id, 0])) });
  });

  await page.goto("/trips");
  const retry = page.getByRole("button", { name: "Try again", exact: true });
  await expect(retry).toBeVisible();
  const scroller = page.getByRole("region", {
    name: "Scrollable trip records",
  });
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  const last = scroller.getByRole("row").filter({ hasText: "10079" });
  await expect(last).toBeInViewport();
  await expect(retry).toBeInViewport();
  expect(requests).toHaveLength(1);
  await retry.click();
  await expect(retry).toBeHidden();
  await expect(
    last.getByRole("button", { name: /^0 comments/ }),
  ).toBeInViewport();
  expect(requests[1]).toContain("row-79");
  expect(requests.slice(1).flat()).not.toContain("row-0");
});

for (const close of ["Escape", "Back"]) {
  test(`${close} cancels the inspector's pending detail and comment reads`, async ({
    page,
  }) => {
    const started: string[] = [];
    const holdCounts = () => {
      started.push("/api/trip-comment-counts");
    };
    for (const path of ["/api/trip-details", "/api/trip-comments"]) {
      await page.route(
        (url) => url.pathname === path,
        (route) => {
          const tripId = new URL(route.request().url()).searchParams.get(
            "tripId",
          );
          if (tripId === trip.trip_id) {
            started.push(path);
            return;
          }
          return route.fulfill({
            json:
              path === "/api/trip-details"
                ? otherTrip
                : { rows: [], nextCursor: null },
          });
        },
      );
    }
    if (close === "Back") {
      await page.route("**/api/trip-comment-counts**", holdCounts);
      await page.route("**/api/analysis-runs", (route) =>
        route.fulfill({ json: [] }),
      );
      await page.goto("/analysis");
      await page.getByRole("link", { name: "Records" }).click();
    } else {
      await page.goto("/trips");
    }
    const details = page.getByRole("button", {
      name: /^Details and comments for trip/,
    });
    await details.first().click();
    const panel = page.getByRole("dialog", { name: "Record details" });
    await expect(
      panel.getByRole("heading", { name: "Record details" }),
    ).toBeFocused();
    await expect
      .poll(() => started.toSorted())
      .toEqual([
        ...(close === "Back" ? ["/api/trip-comment-counts"] : []),
        "/api/trip-comments",
        "/api/trip-details",
      ]);
    const failures = started.map((path) =>
      page.waitForEvent(
        "requestfailed",
        (request) => new URL(request.url()).pathname === path,
      ),
    );
    if (close === "Back") await page.goBack();
    else await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await Promise.all(failures);
    if (close === "Back") {
      await page.unroute("**/api/trip-comment-counts**", holdCounts);
      await page.goForward();
      await expect(details).toHaveCount(2);
      await expect(panel).toHaveCount(0);
    }
    await details.nth(1).click();
    await expect(
      panel.getByText(otherTrip.pickup_at, { exact: true }),
    ).toBeVisible();
  });
}
