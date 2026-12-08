import { choose } from "./picker-test";
import { expect, test } from "@playwright/test";
import type { Snapshot } from "./changes";

test("follow a spike, compare peers, inspect the grouped plan and save evidence", async ({
  page,
}) => {
  await page.goto("/#inbox");
  const details = page.getByRole("complementary", { name: "Incident details" });
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("button", { name: "Request latency spike" })
    .click();
  await details.locator("summary").filter({ hasText: "Activity note" }).click();
  await details.getByLabel("Activity note").fill("Separate inbox draft");
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("link", { name: /Investigate/ })
    .click();
  const investigationHash = new URL(page.url()).hash;
  await page.getByText("Data sources", { exact: true }).click();
  await page.getByRole("link", { name: "Submitted observations" }).click();
  const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(breadcrumb.getByRole("listitem")).toHaveText([
    "Incidents",
    "Inbox",
    "INC-1113",
    "Submitted observations",
  ]);
  await expect(
    breadcrumb.getByRole("link", { name: "INC-1113" }),
  ).toHaveAttribute("href", investigationHash);
  await page.getByRole("button", { name: "Clear zoom" }).click();
  await choose(page, "Device", "edge-fra-02");
  const table = page.getByRole("table", { name: "Telemetry events" });
  await expect(table).toBeVisible({ timeout: 15000 });
  await expect(
    page.getByRole("button", { name: "Latency", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(table).toContainText("743 ms");
  await page.getByRole("button", { name: "Compare fleet" }).click();
  await page.getByText("Inspect query").click();
  await expect(page.getByText(/SELECT .*GROUP BY/i)).toBeVisible();
  await expect(page.getByText(/Relations .*Events, Deployments/)).toBeVisible();
  await page.getByRole("button", { name: /edge-fra-02 13/ }).click();
  await expect(table.getByRole("checkbox")).toHaveCount(13);
  await page.getByRole("button", { name: "Volume", exact: true }).click();
  await page.goBack();
  await expect(table).toBeVisible();
  await page.reload();
  await table
    .getByRole("row")
    .filter({ hasText: "221 ms → 743 ms" })
    .getByRole("checkbox")
    .check();
  await table
    .getByRole("row")
    .filter({ hasText: "restored route" })
    .getByRole("checkbox")
    .check();
  await page.getByRole("button", { name: "Add activity note (2)" }).click();
  await expect(details.getByLabel("Activity note")).toHaveValue(
    /restored route[\s\S]*743 ms/,
  );
  await details.getByRole("button", { name: "Save changes" }).click();
  await expect(
    details.getByRole("button", { name: "Save changes" }),
  ).toBeHidden();
  await details
    .getByRole("button", { name: "Close incident details", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Open incident", exact: true })
    .click();
  await expect(details.getByLabel("Activity note")).toHaveValue(
    "Separate inbox draft",
  );
  await details.getByText("Activity", { exact: true }).press("Enter");
  await details.getByRole("link", { name: "Reopen telemetry window" }).click();
  await expect(page).toHaveURL(/from=\d+/);
  await expect(table).toContainText("restored route");
});

test("telemetry search, zoom, empty results and refresh from the incident API", async ({
  page,
  request,
}) => {
  await page.goto("/#observations");
  const search = page.getByLabel("Search telemetry");
  await search.fill("collector v2 timed out");
  const table = page.getByRole("table", { name: "Telemetry events" });
  await expect(table).toContainText("retrying upload", { timeout: 15000 });
  await page.getByRole("button", { name: /Zoom to/ }).click();
  await expect(table).toContainText("retrying upload");
  await page.getByRole("button", { name: "Clear zoom" }).click();
  await search.fill("unmatched refresh sample");
  await expect(page.getByText("No matching observations")).toBeVisible();
  const { revision }: Snapshot = await (
    await request.get("/api/incidents")
  ).json();
  const response = await request.post("/api/incidents", {
    data: {
      revision,
      change: {
        kind: "observe",
        observation: {
          device: "refresh-test",
          version: "1",
          signal: { kind: "log", line: "Unmatched refresh sample" },
        },
      },
    },
  });
  expect(response.ok()).toBe(true);
  await expect(table).toContainText("refresh-test", { timeout: 12000 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("changing search while PostgreSQL loads shows the latest selection", async ({
  page,
  context,
}) => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await context.route(/\.wasm(?:\?.*)?$/, async (route) => {
    started.resolve();
    await release.promise;
    await route.continue();
  });
  try {
    await page.goto("/#observations?search=no-such-observation");
    await started.promise;
    await page.getByLabel("Search telemetry").fill("collector v2 timed out");
  } finally {
    release.resolve();
  }
  await expect(
    page.getByRole("table", { name: "Telemetry events" }),
  ).toContainText("retrying upload", { timeout: 15000 });
});

test("retry after a failed PostgreSQL download without losing the search", async ({
  page,
  context,
}) => {
  const wasm = /\.wasm(?:\?.*)?$/;
  await context.route(wasm, (route) => route.abort());
  await page.goto("/#observations?search=collector");
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible({ timeout: 10000 });
  await context.unroute(wasm);
  await retry.click();
  await expect(
    page.getByRole("table", { name: "Telemetry events" }),
  ).toContainText("collector v2", { timeout: 15000 });
  await expect(page.getByLabel("Search telemetry")).toHaveValue("collector");
});

test("a conflicting update keeps the activity note and clears snapshot-relative selections", async ({
  page,
  request,
}) => {
  const { revision, workspace }: Snapshot = await (
    await request.get("/api/incidents")
  ).json();
  const ticket = workspace.incidents.find(
    (i) => i.title === "Request latency spike",
  )!;
  await page.goto(
    "/#observations?incident=" + ticket.id + "&device=" + ticket.device,
  );
  const check = page.getByRole("checkbox").first();
  await check.check();
  await page.getByRole("button", { name: "Add activity note (1)" }).click();
  const details = page.getByRole("complementary", { name: "Incident details" });
  const note = details.getByLabel("Activity note");
  const draft = await note.inputValue();
  const response = await request.post("/api/incidents", {
    data: {
      revision,
      change: {
        kind: "observe",
        observation: {
          device: "other",
          version: "1",
          signal: { kind: "log", line: "heartbeat" },
        },
      },
    },
  });
  expect(response.ok()).toBe(true);
  await details.getByRole("button", { name: "Save changes" }).click();
  await expect(details.getByRole("alert")).toContainText("workspace changed");
  await expect(note).toHaveValue(draft);
  await details
    .getByRole("button", { name: "Close incident details", exact: true })
    .click();
  await expect(check).toBeVisible();
  await expect(check).not.toBeChecked();
});
