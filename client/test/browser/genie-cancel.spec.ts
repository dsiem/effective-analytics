import { choose } from "./table-select";
import { expect, test } from "@playwright/test";

const operation = {
  conversationId: "agent-conversation",
  messageId: "agent-response",
  mode: "agent",
  grant: "test-agent-grant",
};
const messagePath = "/api/genie/agent-conversation/messages/agent-response";
const cancelPath =
  "/api/genie/agent-conversation/responses/agent-response/cancel";
const stopped = { ...operation, status: "CANCELLED", state: "cancelled" };
const complete = { ...operation, status: "COMPLETED", state: "completed" };

function holdResponse() {
  let release: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release: () => release() };
}

for (const scenario of [
  "confirmed",
  "completed first",
  "response lost",
] as const) {
  test(`Stopping an Agent response handles ${scenario}`, async ({ page }) => {
    const accept = holdResponse();
    const acknowledgeStop = holdResponse();
    const finishReport = holdResponse();
    const mobile = scenario === "completed first";
    let submissions = 0;
    let stopRequests = 0;
    await page.route("**/api/genie", async (route) => {
      submissions++;
      if (scenario === "confirmed") await accept.promise;
      return route.fulfill({ json: operation });
    });
    await page.route(`**${messagePath}?mode=agent`, (route) => {
      expect(route.request().headers()["x-genie-access"]).toBe(operation.grant);
      return route.fulfill({
        json: stopRequests
          ? stopped
          : { ...operation, status: "in_progress", state: "pending" },
      });
    });
    await page.route(`**${messagePath}/result?mode=agent`, async (route) => {
      if (mobile) await finishReport.promise;
      return route.fulfill({
        json: {
          ...operation,
          text: "Completed before Stop took effect.",
          queries: [],
        },
      });
    });
    await page.route(`**${cancelPath}`, async (route) => {
      expect(route.request().method()).toBe("POST");
      expect(route.request().headers()["x-genie-access"]).toBe(operation.grant);
      stopRequests++;
      if (scenario === "confirmed") await acknowledgeStop.promise;
      return scenario === "response lost"
        ? route.abort("failed")
        : route.fulfill({
            json: scenario === "confirmed" ? stopped : complete,
          });
    });

    if (mobile) await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/");
    const trigger = page.getByRole("button", {
      name: "Ask Genie",
      exact: true,
    });
    await trigger.click();
    const surface = page.getByRole("dialog", { name: "Genie", exact: true });
    await choose(surface.getByLabel("Genie mode"), "Agent");
    const composerName = "Ask a question about taxi data";
    const composer = surface.getByLabel(composerName);
    const form = surface
      .locator("form")
      .filter({ has: page.getByLabel(composerName) });
    const status = surface.getByRole("status");
    const send = form.getByRole("button", {
      name: "Send question",
      exact: true,
    });
    const stop = form.getByRole("button", {
      name: "Stop Agent response",
      exact: true,
    });
    await composer.fill("Count trips");
    await send.click();
    if (scenario === "confirmed") {
      try {
        await expect(
          status.filter({ hasText: "Sending your question" }),
        ).toBeVisible();
        await expect(send).toBeDisabled();
        await expect(stop).toHaveCount(0);
      } finally {
        accept.release();
      }
    }
    await expect(stop).toBeInViewport();
    await expect(send).toHaveCount(0);
    if (scenario === "confirmed") {
      await composer.fill("Compare fares");
      await composer.press("Enter");
      await expect(composer).toHaveValue("Compare fares");
    }
    if (scenario === "confirmed") await stop.press("Enter");
    else await stop.click();

    if (scenario === "confirmed") {
      try {
        await expect(
          status.filter({ hasText: "Stopping Agent response" }),
        ).toBeVisible();
        await expect(stop).toBeDisabled();
        await expect(stop).toBeFocused();
      } finally {
        acknowledgeStop.release();
      }
    }
    if (mobile) {
      try {
        await expect(
          status.filter({ hasText: "Loading Agent report" }),
        ).toBeVisible();
        await expect(send).toBeDisabled();
        await expect(stop).toHaveCount(0);
      } finally {
        finishReport.release();
      }
    }
    if (scenario === "response lost") {
      await expect(surface.getByRole("alert")).toContainText(
        "Stop could not be confirmed",
      );
      await expect(
        page.getByRole("button", { name: "Stop pending answer", exact: true }),
      ).toBeEnabled();
      await page.reload();
      await trigger.click();
      await page.getByRole("button", { name: "Resume answer" }).click();
    }
    await expect(
      page.getByText(
        scenario === "completed first"
          ? "Completed before Stop took effect."
          : "Agent response stopped.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(stop).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "New conversation", exact: true }),
    ).toBeEnabled();
    if (scenario === "confirmed") {
      await expect(composer).toHaveValue("Compare fares");
      await expect(send).toBeEnabled();
    }
    expect(submissions).toBe(1);
    expect(stopRequests).toBe(1);
  });
}
