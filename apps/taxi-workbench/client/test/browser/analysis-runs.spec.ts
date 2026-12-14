import { expectUncovered, fitsViewport } from "./layout";
import { settledFormDialog } from "./form-dialog";
import { expect, test, type Page } from "@playwright/test";

const runsBreadcrumb = (page: Page) =>
  page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Analysis runs", exact: true });

test("an invalid run link shows the notice and keeps recent runs available", async ({
  page,
}) => {
  const detailReads: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/analysis-runs/")) detailReads.push(pathname);
  });
  await page.route("**/api/analysis-runs", (route) =>
    route.fulfill({ json: [] }),
  );

  const notice = page.getByRole("alert").filter({
    hasText:
      "This run link is invalid. Choose a recent run or start a new one.",
  });
  await page.goto("/analysis?run=01");
  await expect(notice).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Recent runs" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "New run" })).toBeVisible();

  await page.getByRole("link", { name: "Analysis runs" }).click();
  await expect(page).toHaveURL(/\/analysis$/);
  await expect(
    page.getByRole("heading", { name: "Recent runs" }),
  ).toBeVisible();
  await expect(notice).toBeHidden();
  expect(detailReads).toEqual([]);
});

test("a denied report still lets the user reuse the completed run’s inputs", async ({
  page,
}) => {
  const message = "This report is under lock. You need permission to read it.";
  await page.route("**/api/analysis-runs/123", (route) =>
    route.fulfill({
      json: {
        id: 123,
        state: "succeeded",
        requestedBy: "Avery Morgan",
        input: {
          baselineWeek: "2016-01-04",
          comparisonWeek: "2016-01-11",
          minimumTrips: 75,
        },
        startedAt: Date.UTC(2026, 10, 19, 8),
        endedAt: Date.UTC(2026, 10, 19, 8, 1),
        reason: null,
      },
    }),
  );
  await page.route("**/api/analysis-runs/123/result", (route) =>
    route.fulfill({
      status: 403,
      json: { error: { code: "permission_denied", message } },
    }),
  );
  await page.goto("/analysis?run=123");
  await expect(page.getByRole("alert")).toHaveText(message);
  await expect(
    page.getByRole("alert").locator('svg[aria-hidden="true"]'),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Run #123" })).toBeVisible();
  await expect(
    page.getByText("Minimum trips per week", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("75", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reuse these inputs" }).click();
  const form = page.getByRole("dialog", { name: "New analysis run" });
  await expect(form.getByLabel("Baseline week starts")).toHaveValue(
    "2016-01-04",
  );
  await expect(form.getByLabel("Comparison week starts")).toHaveValue(
    "2016-01-11",
  );
  await expect(form.getByLabel("Minimum trips per week")).toHaveValue("75");
});

test("a delayed report cannot replace a permission denial after reopening the run", async ({
  page,
}) => {
  const run = {
    id: 123,
    state: "succeeded",
    startedAt: null,
    endedAt: null,
    requestedBy: null,
  };
  const input = {
    baselineWeek: "2016-01-04",
    comparisonWeek: "2016-01-11",
    minimumTrips: 50,
  };
  await page.route("**/api/analysis-runs", (route) =>
    route.fulfill({ json: [run] }),
  );
  await page.route("**/api/analysis-runs/123", (route) =>
    route.fulfill({ json: { ...run, input, reason: null } }),
  );
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reads = 0;
  await page.route("**/api/analysis-runs/123/result", async (route) => {
    if (++reads === 1) {
      await held;
      return route.fulfill({ json: { input, rows: [] } });
    }
    return route.fulfill({
      status: 403,
      json: {
        error: { code: "permission_denied", message: "Report access revoked." },
      },
    });
  });
  try {
    const pendingRequest = page.waitForRequest(
      (request) =>
        new URL(request.url()).pathname === "/api/analysis-runs/123/result",
    );
    await page.goto("/analysis?run=123");
    const firstRequest = await pendingRequest;
    await expect.poll(() => reads).toBe(1);
    await runsBreadcrumb(page).click();
    await page.getByRole("link", { name: /Run #123/ }).click();
    const denied = page.getByText("Report access revoked.");
    await expect(denied).toBeVisible();
    release();
    await (await firstRequest.response())?.finished();
    await expect(
      page.getByRole("button", { name: "Reuse these inputs" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Route changes" }),
    ).toHaveCount(0);
    await expect(denied).toBeVisible();
  } finally {
    release();
  }
});

test("a status permission denial clears the stale running state", async ({
  page,
}) => {
  const message = "This run is under lock. You need permission to open it.";
  await page.clock.install();
  let allowed = true;
  await page.route("**/api/analysis-runs/123", (route) =>
    route.fulfill(
      allowed
        ? {
            json: {
              id: 123,
              state: "running",
              requestedBy: "Avery Morgan",
              startedAt: null,
              endedAt: null,
              input: null,
              reason: null,
            },
          }
        : {
            status: 403,
            json: { error: { code: "permission_denied", message } },
          },
    ),
  );
  await page.goto("/analysis?run=123");
  const running = page.getByRole("status").filter({ hasText: "Running" });
  await expect(running).toBeVisible();
  allowed = false;
  await page.clock.fastForward("00:30");
  await expect(page.getByRole("alert")).toHaveText(message);
  await expect(running).toBeHidden();
  await expect(page.getByText("Started by Avery Morgan")).toBeHidden();
  allowed = true;
  await page.getByRole("button", { name: "Check status" }).click();
  await expect(running).toBeVisible();
});

async function analysisRun(page: Page) {
  const input = {
    baselineWeek: "2016-01-04",
    comparisonWeek: "2016-01-18",
    minimumTrips: 75,
  };
  const submissions: unknown[] = [];
  const startedAt = Date.now() - 15_000;
  let state: "running" | "succeeded" = "running";
  let reportReads = 0;
  const summary = () => ({
    id: 123,
    state,
    requestedBy: "Avery Morgan",
    startedAt,
    endedAt: state === "succeeded" ? startedAt + 15_000 : null,
  });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.route("**/api/metadata", (route) =>
    route.fulfill({
      json: { from: "2016-01-01", to: "2016-02-29", trips: 10_000 },
    }),
  );
  await page.route("**/api/analysis-runs", (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({
        json:
          state === "succeeded" || submissions.length > 1 ? [summary()] : [],
      });
    }
    submissions.push(route.request().postDataJSON());
    return submissions.length === 1
      ? route.fulfill({
          status: 504,
          json: {
            error: {
              code: "workspace_timeout",
              message: "Databricks request timed out.",
            },
          },
        })
      : route.fulfill({ status: 202, json: { id: 123 } });
  });
  await page.route("**/api/analysis-runs/123", (route) =>
    route.fulfill({ json: { ...summary(), input, reason: null } }),
  );
  await page.route("**/api/analysis-runs/123/result", (route) => {
    reportReads++;
    return route.fulfill({
      json: {
        input,
        rows: [
          {
            pickupZip: "10001",
            dropoffZip: "10002",
            timeBand: "morning",
            baselineCount: 110,
            comparisonCount: 120,
            baselineP90Minutes: 11.5,
            comparisonP90Minutes: 15,
          },
        ],
      },
    });
  });

  return {
    input,
    submissions,
    get reportReads() {
      return reportReads;
    },
    complete() {
      state = "succeeded";
    },
  };
}

async function newRunForm(page: Page) {
  await page.goto("/analysis");
  await expect(
    page.getByRole("heading", { name: "Analysis runs" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Recent runs" }),
  ).toBeVisible();
  await expect(page.getByLabel("Baseline week starts")).toBeHidden();
  await page.getByRole("button", { name: "New run", exact: true }).click();
  return settledFormDialog(page, "New analysis run");
}

test("a new analysis validates dates and trip counts before submission @webkit", async ({
  page,
}) => {
  const { input, submissions } = await analysisRun(page);
  const form = await newRunForm(page);
  const baseline = form.getByLabel("Baseline week starts");
  const comparison = form.getByLabel("Comparison week starts");
  const minimum = form.getByLabel("Minimum trips per week");
  await expect(baseline).toHaveValue("");
  await expect(comparison).toHaveValue("");
  await baseline.fill("2016-02-31");
  await form.getByRole("button", { name: "Run analysis" }).click();
  await expect(baseline).toHaveAccessibleDescription(/valid date/);
  await expect(baseline).toBeFocused();
  await expect(comparison).toHaveAccessibleDescription("Enter a week start.");
  expect(submissions).toHaveLength(0);
  await baseline.fill(input.baselineWeek);
  const comparisonPicker = form.getByRole("button", {
    name: "Choose comparison week start",
  });
  await comparisonPicker.click();
  const calendar = page.getByRole("dialog", {
    name: "Choose comparison week start",
  });
  await calendar.getByRole("button", { name: /January 18, 2016/ }).click();
  await expect(comparison).toHaveValue(input.comparisonWeek);
  await expect(calendar).toHaveCount(0);
  await expect(comparisonPicker).toBeFocused();
  for (const invalid of ["0", "9007199254740990.5", "1.0000000000000001"]) {
    await minimum.fill(invalid);
    await form.getByRole("button", { name: "Run analysis" }).click();
    await expect(minimum).toHaveAttribute("aria-invalid", "true");
    await expect(minimum).toHaveAccessibleDescription(/whole number of trips/);
    await expect(minimum).toBeFocused();
    await expect(form.locator('[aria-invalid="true"]')).toHaveCount(1);
    expect(submissions).toHaveLength(0);
  }
  await minimum.fill(`${input.minimumTrips}.0e0`);
  await expect(form.locator('[aria-invalid="true"]')).toHaveCount(0);
});

test("analysis retries safely and a run link resumes monitoring @webkit", async ({
  page,
}) => {
  const run = await analysisRun(page);
  const { input, submissions } = run;
  const form = await newRunForm(page);
  await form.getByLabel("Baseline week starts").fill(input.baselineWeek);
  await form.getByLabel("Comparison week starts").fill(input.comparisonWeek);
  await form
    .getByLabel("Minimum trips per week")
    .fill(`${input.minimumTrips}.0e0`);
  await page.getByRole("button", { name: "Run analysis", exact: true }).click();
  await expect(page.getByText("Databricks request timed out.")).toBeVisible();
  expect(submissions).toHaveLength(1);
  await page.getByRole("button", { name: "Retry submission" }).click();
  await expect(page).toHaveURL(/\/analysis\?run=123$/);
  await expect(form).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Recent runs" })).toBeHidden();
  await expect(
    page.getByRole("status").filter({ hasText: "Running" }),
  ).toBeVisible();
  await expect(
    page.getByText("Started by Avery Morgan", { exact: true }),
  ).toBeVisible();
  expect(submissions).toHaveLength(2);
  expect(submissions[1]).toEqual(submissions[0]);
  expect(submissions[1]).toMatchObject({ input });
  expect(run.reportReads).toBe(0);

  await page.clock.install();
  await page.reload();
  await expect(
    page.getByRole("status").filter({ hasText: "Running" }),
  ).toBeVisible();
  await expect(
    page.getByText("Started by Avery Morgan", { exact: true }),
  ).toBeVisible();
  run.complete();
  await page.clock.fastForward(3_000);
  await expect(page.getByRole("cell", { name: "+3 min 30 s" })).toBeVisible({
    timeout: 10_000,
  });
  await expect(
    page.getByRole("cell", { name: "+3 min 30 s" }),
  ).toBeInViewport();
  await page.getByText("Compare weeks in a chart", { exact: true }).click();
  const inspection = page.getByRole("slider", {
    name: /Inspect P90 trip time/,
  });
  await inspection.focus();
  await expect(page.getByRole("tooltip")).toContainText(
    "Baseline week: 11 min 30 s, Comparison week: 15 min",
  );
  await expect(runsBreadcrumb(page)).toHaveAttribute("href", "/analysis");
  await expect(
    page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Analysis runs", exact: true }),
  ).toHaveAttribute("href", "/analysis");
  expect(submissions).toHaveLength(2);
  expect(run.reportReads).toBe(1);
});

test("a completed run lets users reuse its inputs or start fresh @webkit", async ({
  page,
}) => {
  const run = await analysisRun(page);
  const { input } = run;
  run.complete();
  await page.goto("/analysis?run=123");
  await expect(page.getByRole("cell", { name: "+3 min 30 s" })).toBeVisible();
  const reuse = page.getByRole("button", { name: "Reuse these inputs" });
  const tooltip = page.getByRole("tooltip", {
    name: "Same question, different week?",
  });
  await expect(tooltip).toBeHidden();
  await page.getByRole("button", { name: "New run", exact: true }).focus();
  await page.keyboard.press("Tab");
  await reuse.focus();
  await expect(tooltip).toBeVisible();
  await expect(reuse).toHaveAccessibleDescription(
    "Same question, different week?",
  );
  await page.keyboard.press("Escape");
  await expect(tooltip).toBeHidden();
  await page.getByRole("button", { name: "New run", exact: true }).focus();
  await reuse.hover();
  await expect(tooltip).toBeVisible();
  await reuse.click();
  const form = await settledFormDialog(page, "New analysis run");
  const baseline = form.getByLabel("Baseline week starts");
  const comparison = form.getByLabel("Comparison week starts");
  const minimum = form.getByLabel("Minimum trips per week");
  await expect(baseline).toHaveValue(input.baselineWeek);
  await expect(comparison).toHaveValue(input.comparisonWeek);
  await expect(minimum).toHaveValue(String(input.minimumTrips));
  await form.getByRole("button", { name: "Close", exact: true }).click();
  await expect(reuse).toBeFocused();
  await page.getByRole("button", { name: "New run", exact: true }).click();
  await expect(baseline).toHaveValue("");
  await expect(comparison).toHaveValue("");
  await expect(minimum).toHaveValue("50");
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  expect(run.submissions).toHaveLength(0);
});

test("a late submission refreshes the reopened history and keeps the user on it", async ({
  page,
}) => {
  const run = {
    id: 123,
    state: "running",
    startedAt: null,
    endedAt: null,
    requestedBy: null,
  };
  let acceptSubmission = () => {};
  const pending = new Promise<void>((resolve) => {
    acceptSubmission = resolve;
  });
  let accepted = false;
  await page.route("**/api/analysis-runs", async (route) => {
    if (route.request().method() === "POST") {
      await pending;
      accepted = true;
      return route.fulfill({ status: 202, json: { id: run.id } });
    }
    return route.fulfill({ json: accepted ? [run] : [] });
  });

  await page.goto("/trips");
  await page.getByRole("link", { name: "Analysis runs", exact: true }).click();
  await page.getByRole("button", { name: "New run", exact: true }).click();
  const form = await settledFormDialog(page, "New analysis run");
  const baseline = form.getByLabel("Baseline week starts");
  await expect(baseline).toBeFocused();
  await baseline.fill("2016-01-04");
  const comparison = form.getByLabel("Comparison week starts");
  await comparison.fill("2016-01-11");
  await expect(comparison).toHaveValue("2016-01-11");
  await Promise.all([
    page.waitForRequest(
      (request) =>
        new URL(request.url()).pathname === "/api/analysis-runs" &&
        request.method() === "POST",
    ),
    page.getByRole("button", { name: "Run analysis", exact: true }).click(),
  ]);
  await page.goBack();
  await expect(page).toHaveURL("/trips");
  await page.goForward();
  await expect(
    page.getByRole("heading", { name: "Recent runs" }),
  ).toBeVisible();
  await expect(page.getByText("No runs yet.", { exact: false })).toBeVisible();

  acceptSubmission();
  await expect(page.getByRole("link", { name: /Run #123/ })).toBeVisible();
  await expect(page).toHaveURL("/analysis");
});

test("a phone can return from the end of a long report and reopen it from history @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const input = {
    baselineWeek: "2016-01-04",
    comparisonWeek: "2016-01-11",
    minimumTrips: 20,
  };
  const summary = {
    id: 321,
    state: "succeeded",
    requestedBy: "Avery Morgan",
    startedAt: Date.UTC(2026, 0, 20),
    endedAt: Date.UTC(2026, 0, 20, 0, 1),
  };
  await page.route("**/api/analysis-runs", (route) =>
    route.fulfill({ json: [summary] }),
  );
  await page.route("**/api/analysis-runs/321", (route) =>
    route.fulfill({ json: { ...summary, input, reason: null } }),
  );
  await page.route("**/api/analysis-runs/321/result", (route) =>
    route.fulfill({
      json: {
        input,
        rows: Array.from({ length: 50 }, (_, i) => ({
          pickupZip: String(10001 + i),
          dropoffZip: "10010",
          timeBand: "morning",
          baselineCount: 35,
          comparisonCount: 41,
          baselineP90Minutes: 12,
          // The last three routes change by +1, 0 and −1 second.
          comparisonP90Minutes: i < 47 ? 14 : 12 + (48 - i) / 60,
        })),
      },
    }),
  );

  await page.goto("/analysis?zip=10001&run=321");
  const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText(
    "Run #321",
  );
  const history = runsBreadcrumb(page);
  const last = page.getByRole("cell", { name: /10050.*10010/ });
  await last.scrollIntoViewIfNeeded();
  await expect(
    page.getByRole("cell", { name: "+1 s Unfavorable" }),
  ).toBeVisible();
  await expect(page.getByRole("cell", { name: "0 s Equal" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "11 min 59 s" })).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "−1 s Favorable" }),
  ).toBeVisible();
  await expectUncovered(last);
  await expectUncovered(history);
  await expectUncovered(
    page.getByRole("columnheader", { name: "Change", exact: true }),
  );
  await expect(history).toHaveAttribute("href", "/analysis?zip=10001");
  await fitsViewport(page);
  await history.click();
  await expect(page).toHaveURL("/analysis?zip=10001");
  const entry = page.getByRole("link", { name: /Run #321/ });
  await expect(entry).toHaveAttribute("href", "/analysis?zip=10001&run=321");
  await expect(page.getByRole("cell", { name: /10050.*10010/ })).toBeHidden();
  await entry.focus();
  await entry.press("Enter");
  const heading = page.getByRole("heading", { name: "Run #321" });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await page.getByRole("button", { name: "New run", exact: true }).click();
  const form = page.getByRole("dialog", {
    name: "New analysis run",
    exact: true,
  });
  await expect(form.getByLabel("Baseline week starts")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL("/analysis?zip=10001");
  await expect(form).toHaveCount(0);
  await expect(entry).toBeVisible();
});

test("filter-only navigation keeps the run form and settled access reads", async ({
  page,
}) => {
  const input = {
    baselineWeek: "2016-01-04",
    comparisonWeek: "2016-01-11",
    minimumTrips: 20,
  };
  const summary = {
    id: 321,
    state: "succeeded",
    requestedBy: "Avery Morgan",
    startedAt: Date.UTC(2026, 0, 20),
    endedAt: Date.UTC(2026, 0, 20, 0, 1),
  };
  const reads = { status: 0, report: 0 };
  await page.route("**/api/analysis-runs/321", (route) => {
    reads.status++;
    return route.fulfill({ json: { ...summary, input, reason: null } });
  });
  await page.route("**/api/analysis-runs/321/result", (route) => {
    reads.report++;
    return route.fulfill({
      json: {
        input,
        rows: [],
      },
    });
  });

  await page.goto("/analysis?zip=10001&run=321");
  await expect(page.getByRole("heading", { name: "Run #321" })).toBeVisible();
  await page.getByRole("button", { name: "New run", exact: true }).click();
  const form = await settledFormDialog(page, "New analysis run");
  const baseline = form.getByLabel("Baseline week starts");
  await baseline.fill("2016-02-01");

  await page.evaluate(() => {
    history.pushState(null, "", "/analysis?zip=10002&run=321");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });

  await expect(page).toHaveURL("/analysis?zip=10002&run=321");
  await expect(baseline).toHaveValue("2016-02-01");
  expect(reads).toEqual({ status: 1, report: 1 });
});

test("same inputs share a pending submission and retry with the same ID after reopening", async ({
  page,
}) => {
  const input = {
    baselineWeek: "2016-01-04",
    comparisonWeek: "2016-01-11",
    minimumTrips: 50,
  };
  const summary = {
    id: 123,
    state: "queued",
    startedAt: null,
    endedAt: null,
    requestedBy: null,
  };
  const submissions: unknown[] = [];
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let accept = false;
  await page.route("**/api/analysis-runs", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: [] });
    submissions.push(route.request().postDataJSON());
    if (accept) return route.fulfill({ status: 202, json: { id: summary.id } });
    await pending;
    return route.fulfill({
      status: 504,
      json: {
        error: {
          code: "workspace_timeout",
          message: "Databricks request timed out.",
        },
      },
    });
  });
  await page.route("**/api/analysis-runs/123", (route) =>
    route.fulfill({ json: { ...summary, input, reason: null } }),
  );
  const submit = async () => {
    await page.getByRole("button", { name: "New run", exact: true }).click();
    const form = await settledFormDialog(page, "New analysis run");
    await form.getByLabel("Baseline week starts").fill(input.baselineWeek);
    await form.getByLabel("Comparison week starts").fill(input.comparisonWeek);
    await form
      .getByRole("button", { name: "Run analysis", exact: true })
      .click();
  };
  const reopen = async () => {
    await page.goBack();
    await expect(page).toHaveURL("/trips");
    await page.goForward();
    await expect(page).toHaveURL("/analysis");
  };

  try {
    await page.goto("/trips");
    await page
      .getByRole("link", { name: "Analysis runs", exact: true })
      .click();
    await submit();
    await expect.poll(() => submissions.length).toBe(1);
    await reopen();
    await submit();
    await expect(
      page.getByRole("button", { name: "Starting…" }),
    ).toBeDisabled();
    release();
    await expect(page.getByText("Databricks request timed out.")).toBeVisible();
    expect(submissions).toHaveLength(1);

    await reopen();
    accept = true;
    await submit();
    await expect(page).toHaveURL("/analysis?run=123");
    expect(submissions).toHaveLength(2);
    expect(submissions[1]).toEqual(submissions[0]);

    await runsBreadcrumb(page).click();
    await submit();
    await expect(page).toHaveURL("/analysis?run=123");
    expect(submissions).toHaveLength(3);
    expect(submissions[2]).toMatchObject({ input });
    expect(submissions[2]).not.toEqual(submissions[1]);
  } finally {
    release();
  }
});

test("the analysis calendar opens without dataset bounds", async ({ page }) => {
  await page.route("**/api/metadata", (route) =>
    route.fulfill({
      status: 503,
      json: {
        error: {
          code: "warehouse_unavailable",
          message: "Metadata unavailable",
        },
      },
    }),
  );
  await page.route("**/api/analysis-runs", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/analysis");
  await page.getByRole("button", { name: "New run" }).click();
  const form = await settledFormDialog(page, "New analysis run");
  const picker = form.getByRole("button", {
    name: "Choose baseline week start",
  });
  await picker.click();
  await expect(page.getByLabel("Calendar month")).toBeVisible();
  await expect(page.getByLabel("Calendar month")).not.toHaveAttribute(
    "min",
    /.+/,
  );
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Calendar month")).toBeHidden();
  await expect(picker).toBeFocused();
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "New run" })).toBeFocused();
});
