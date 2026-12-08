import { expect, test } from "@playwright/test";
import type { Snapshot } from "./changes";

test("follow a spike, compare peers, inspect the grouped plan and save evidence", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Request latency spike", exact: true })
    .first()
    .click();
  await page.getByRole("link", { name: "Investigate telemetry" }).click();
  await page.getByText("Data sources", { exact: true }).click();
  await page.getByRole("link", { name: "Submitted observations" }).click();
  await page.getByRole("button", { name: "Clear zoom" }).click();
  await page.getByLabel("Device", { exact: true }).selectOption("edge-fra-02");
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
  await page.getByRole("button", { name: "Add to handoff (2)" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Handoff note")).toHaveValue(
    /restored route[\s\S]*743 ms/,
  );
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).toHaveCount(0);
  await page
    .getByRole("button", { name: "Open incident", exact: true })
    .click();
  await dialog.getByRole("link", { name: "Reopen telemetry window" }).click();
  await expect(page).toHaveURL(/from=\d+/);
  await expect(table).toContainText("restored route");
});

test("mobile search, zoom, empty results and refresh from the incident API", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#observations");
  const search = page.getByLabel("Search telemetry");
  await search.fill("collector v2 timed out");
  const table = page.getByRole("table", { name: "Telemetry events" });
  await expect(table).toContainText("retrying upload", { timeout: 15000 });
  await page.getByRole("button", { name: /Zoom to/ }).click();
  await expect(table).toContainText("retrying upload");
  await page.getByRole("button", { name: "Clear zoom" }).click();
  await search.fill("unmatched mobile sample");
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
          device: "mobile-test",
          version: "1",
          signal: { kind: "log", line: "Unmatched mobile sample" },
        },
      },
    },
  });
  expect(response.ok()).toBe(true);
  await expect(table).toContainText("mobile-test", { timeout: 12000 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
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

test("a conflicting update keeps the handoff draft and clears snapshot-relative selections", async ({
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
  await page.getByRole("button", { name: "Add to handoff (1)" }).click();
  const dialog = page.getByRole("dialog");
  const note = dialog.getByLabel("Handoff note");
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
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog.getByRole("alert")).toContainText("workspace changed");
  await expect(note).toHaveValue(draft);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(check).toBeVisible();
  await expect(check).not.toBeChecked();
});
