import { choose } from "./table-select";
import { expect } from "@playwright/test";
import { tripPreviewResponse, tripSummaryFor } from "../trip-fixture";
import type {
  TripComment,
  TripCommentInput,
} from "@effective-analytics/taxi-contracts/trip-comments";
import { trip, author, test } from "./trip-comment-fixture";

test("drafts follow the trip ID when refreshed record details change", async ({
  page,
}) => {
  await page.route("**/api/trip-comments**", (route) =>
    route.fulfill({ json: { rows: [], nextCursor: null } }),
  );
  await page.goto("/trips");
  const inspect = page.getByRole("button", {
    name: /^Details and comments for trip/,
  });
  await inspect.first().click();
  const panel = page.getByRole("dialog", {
    name: "Record details",
    exact: true,
  });
  const field = panel.getByRole("textbox", { name: "Add a comment" });
  await field.fill("Keep investigating this trip");
  await page.keyboard.press("Escape");
  await page.route("**/api/trips**", (route) =>
    route.fulfill(tripPreviewResponse([{ ...tripSummaryFor(trip), fare: 25 }])),
  );
  await page.route("**/api/trip-details?**", (route) =>
    route.fulfill({ json: { ...trip, fare: 25 } }),
  );
  await page.getByRole("button", { name: "Sort order" }).click();
  await choose(page.getByLabel("Default order"), "Highest fare");
  await page.getByRole("button", { name: "Apply sort" }).click();
  await expect(
    page.getByRole("cell", { name: "$25.00", exact: true }),
  ).toBeVisible();
  await inspect.first().click();
  await expect(panel).toContainText("$25.00");
  await expect(field).toHaveValue("Keep investigating this trip");
});

test("failed posts keep the draft across inspection and retry the same submission", async ({
  page,
}) => {
  let failing = true;
  const submitted: TripCommentInput[] = [];
  const stored: TripComment[] = [];
  await page.route("**/api/trip-comments**", (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { rows: stored, nextCursor: null } });
    const input = route.request().postDataJSON() as TripCommentInput;
    submitted.push(input);
    if (failing)
      return route.fulfill({
        status: 503,
        json: {
          error: {
            code: "lakebase_unavailable",
            message: "Comments are temporarily unavailable.",
          },
        },
      });
    const saved = { ...input, author, created_at: "2026-11-14T10:00:00Z" };
    stored.push(saved);
    return route.fulfill({ json: saved });
  });
  await page.goto("/trips");
  const inspect = page.getByRole("button", {
    name: /^Details and comments for trip/,
  });
  await inspect.first().click();
  const panel = page.getByRole("dialog", {
    name: "Record details",
    exact: true,
  });
  const field = panel.getByRole("textbox", {
    name: "Add a comment",
    exact: true,
  });
  await field.fill("My unsaved investigation");
  await panel
    .getByRole("button", { name: "Post comment", exact: true })
    .click();
  await expect(panel.getByRole("alert")).toContainText(
    "Your draft is kept here",
  );
  await expect(field).toHaveValue("My unsaved investigation");
  await page.keyboard.press("Escape");
  await inspect.nth(1).click();
  await expect(field).toHaveValue("");
  await page.keyboard.press("Escape");
  await inspect.first().click();
  await expect(field).toHaveValue("My unsaved investigation");
  failing = false;
  await panel
    .getByRole("button", { name: "Post comment", exact: true })
    .click();
  await expect(field).toHaveValue("");
  expect(submitted).toHaveLength(2);
  expect(submitted[1]).toEqual(submitted[0]);
});

test("trip drafts survive workspace navigation until the workspace reloads", async ({
  page,
}) => {
  await page.route("**/api/analysis-runs", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/trip-comments**", (route) =>
    route.fulfill({ json: { rows: [], nextCursor: null } }),
  );
  await page.goto("/analysis");
  await page.getByRole("link", { name: "Records" }).click();
  const inspect = page.getByRole("button", {
    name: /^Details and comments for trip/,
  });
  const panel = page.getByRole("dialog", { name: "Record details" });
  const field = panel.getByRole("textbox", { name: "Add a comment" });
  await inspect.first().click();
  await field.fill("Draft for this trip");
  await page.keyboard.press("Escape");
  await inspect.nth(1).click();
  await field.fill("Draft for a different trip");

  await page.goBack();
  await expect(page).toHaveURL(/\/analysis$/);
  await expect(panel).toHaveCount(0);
  await page.goForward();
  await expect(inspect).toHaveCount(2);
  await expect(panel).toHaveCount(0);
  await inspect.first().click();
  await expect(field).toHaveValue("Draft for this trip");
  await page.keyboard.press("Escape");
  await inspect.nth(1).click();
  await expect(field).toHaveValue("Draft for a different trip");

  await page.reload();
  await inspect.first().click();
  await expect(field).toHaveValue("");
});

test("a post that fails off the Trips page retries the original input after returning", async ({
  page,
}) => {
  await page.route("**/api/analysis-runs", (route) =>
    route.fulfill({ json: [] }),
  );
  const submitted: TripCommentInput[] = [];
  let finishPost = () => {};
  const pending = new Promise<void>((resolve) => {
    finishPost = resolve;
  });
  await page.route("**/api/trip-comments**", async (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { rows: [], nextCursor: null } });
    const input = route.request().postDataJSON() as TripCommentInput;
    submitted.push(input);
    if (submitted.length === 1) {
      await pending;
      return route.fulfill({
        status: 503,
        json: {
          error: {
            code: "lakebase_unavailable",
            message: "Comments are temporarily unavailable.",
          },
        },
      });
    }
    return route.fulfill({
      json: { ...input, author, created_at: "2026-11-14T10:00:00Z" },
    });
  });
  await page.goto("/analysis");
  await page.getByRole("link", { name: "Records" }).click();
  const inspect = page.getByRole("button", {
    name: /^Details and comments for trip/,
  });
  const panel = page.getByRole("dialog", { name: "Record details" });
  const field = panel.getByRole("textbox", { name: "Add a comment" });
  const post = panel.getByRole("button", { name: "Post comment" });
  await inspect.first().click();
  await expect(panel.getByText("Payment", { exact: true })).toBeVisible();
  await field.fill("Keep the original trip snapshot");
  await post.click();
  await expect.poll(() => submitted.length).toBe(1);

  await page.goBack();
  await expect(page).toHaveURL(/\/analysis$/);
  await expect(panel).toHaveCount(0);
  const failed = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/trip-comments" &&
      response.request().method() === "POST" &&
      response.status() === 503,
    { timeout: 5_000 },
  );
  finishPost();
  await failed;
  await page.route("**/api/trip-details?**", (route) =>
    route.fulfill({ json: { ...trip, fare: 25 } }),
  );
  await page.goForward();
  await expect(inspect).toHaveCount(2);
  await expect(panel).toHaveCount(0);
  await inspect.first().click();
  await expect(
    panel.getByRole("region", { name: "Selected trip" }),
  ).toContainText("$25.00");
  await expect(field).toHaveValue("Keep the original trip snapshot");
  await post.click();
  await expect(panel.getByRole("status")).toHaveText("Comment posted");
  expect(submitted).toHaveLength(2);
  expect(submitted[1]).toEqual(submitted[0]);
});

test("typing while a comment posts keeps the new draft with a distinct retry identity", async ({
  page,
}) => {
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const submitted: TripCommentInput[] = [];
  const stored: TripComment[] = [];
  await page.route("**/api/trip-comments**", async (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { rows: stored, nextCursor: null } });
    const input = route.request().postDataJSON() as TripCommentInput;
    submitted.push(input);
    if (submitted.length === 1) await pending;
    const saved = { ...input, author, created_at: "2026-11-14T10:00:00Z" };
    stored.push(saved);
    return route.fulfill({ json: saved });
  });
  await page.goto("/trips");
  await page
    .getByRole("button", { name: /^Details and comments for trip/ })
    .first()
    .click();
  const panel = page.getByRole("dialog", { name: "Record details" });
  const field = panel.getByRole("textbox", { name: "Add a comment" });
  await field.fill("First finding");
  await panel
    .getByRole("button", { name: "Post comment", exact: true })
    .click();
  await expect.poll(() => submitted.length).toBe(1);
  await field.fill("Next finding, typed while posting");
  release();
  await expect(panel.getByRole("status")).toHaveText("Comment posted");
  await expect(field).toHaveValue("Next finding, typed while posting");
  await panel
    .getByRole("button", { name: "Post comment", exact: true })
    .click();
  await expect(field).toHaveValue("");
  expect(submitted).toHaveLength(2);
  expect(submitted[1]?.id).not.toBe(submitted[0]?.id);
});
