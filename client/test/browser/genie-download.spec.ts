import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("downloads the full Chat CSV on demand without navigating away @chromium", async ({
  page,
  context,
}) => {
  const operation = {
    conversationId: "conv",
    messageId: "msg",
    grant: "test-chat-grant",
  };
  const path = "/api/genie/conv/messages/msg";
  const csv = "trips\r\n1\r\n2\r\n";
  const filePath = `${path}/attachments/query/csv`;
  await page.route("**/api/genie", (route) =>
    route.fulfill({ json: operation }),
  );
  await page.route(`**${path}`, (route) =>
    route.fulfill({
      json: { ...operation, state: "completed", status: "COMPLETED" },
    }),
  );
  await page.route(`**${path}/result`, (route) =>
    route.fulfill({
      json: {
        ...operation,
        text: "Query ready",
        queries: [
          {
            attachmentId: "query",
            sql: "SELECT 1",
            description: "Trips",
            columns: [{ name: "trips", kind: "number" }],
            rows: [["1"]],
            truncated: true,
          },
        ],
      },
    }),
  );
  let downloads = 0;
  await context.route(`**${filePath}`, (route) => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postData()).toBe("grant=test-chat-grant");
    expect(new URL(route.request().url()).search).toBe("");
    downloads++;
    return route.fulfill({
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": 'attachment; filename="genie-results.csv"',
      },
      body: csv,
    });
  });

  await page.goto("/?zip=10001");
  await page.getByRole("button", { name: "Ask Genie", exact: true }).click();
  await page
    .getByLabel("Ask a question about taxi data")
    .fill("How many trips?");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.getByText("Query ready")).toBeVisible();
  const downloadButton = page.getByRole("button", {
    name: "Download full CSV",
  });
  await expect(downloadButton).toBeHidden();
  await page.getByLabel("Result details", { exact: true }).click();
  await expect(page.getByText("SELECT 1", { exact: true })).toBeVisible();
  await expect(downloadButton).toBeVisible();
  expect(downloads).toBe(0);

  const pending = page.waitForEvent("download");
  await downloadButton.click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("genie-results.csv");
  expect(await readFile(await download.path(), "utf8")).toBe(csv);
  expect(downloads).toBe(1);
  await expect(page).toHaveURL("/?zip=10001");
});
