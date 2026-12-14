import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cp,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
import { build, preview } from "vite";
import {
  installPacked,
  standaloneConsumer,
  productionGraph,
} from "./install-packed.mjs";

async function openConsumer(t, root, configFile = false) {
  const config = { root, configFile, logLevel: "error" };
  await build(config);
  const server = await preview({
    ...config,
    preview: { host: "127.0.0.1", port: 0 },
  });
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const url = server.resolvedUrls.local[0];
  await page.goto(url);
  return { page, url };
}

test("an external application can use the packed table with Effect", async (t) => {
  const consumer = await mkdtemp(join(tmpdir(), "table-consumer-"));
  t.after(() => rm(consumer, { recursive: true, force: true }));
  const playground = new URL("../../apps/table-playground/", import.meta.url);
  await copyFile(new URL("main.ts", playground), join(consumer, "main.ts"));
  await writeFile(
    join(consumer, "index.html"),
    `<!doctype html>
     <div id="table" data-analytics-ui></div>
     <script type="module">
       import "@effective-analytics/table/styles.css";
       import "./main.ts";
     </script>`,
  );
  const { dependencies } = JSON.parse(
    await readFile(new URL("package.json", playground), "utf8"),
  );
  await writeFile(
    join(consumer, "package.json"),
    JSON.stringify({
      private: true,
      type: "module",
      dependencies: {
        "@effective-analytics/table": "file:./table.tgz",
        effect: dependencies.effect,
      },
    }),
  );
  await installPacked(consumer, ["ui-controls", "table"]);
  const installed = execFileSync(
    "pnpm",
    ["list", "--prod", "--depth", "Infinity", "--json"],
    { cwd: consumer, encoding: "utf8" },
  );
  assert.doesNotMatch(installed, /"@effective-analytics\/workbench-/);

  const { compilerOptions } = JSON.parse(
    await readFile(new URL("./browser/tsconfig.json", import.meta.url), "utf8"),
  );
  await writeFile(join(consumer, "styles.d.ts"), 'declare module "*.css";');
  await writeFile(
    join(consumer, "tsconfig.json"),
    JSON.stringify({ compilerOptions, include: ["main.ts", "styles.d.ts"] }),
  );
  execFileSync(resolve("node_modules/.bin/tsc"), ["-p", consumer], {
    stdio: "inherit",
  });

  const { page } = await openConsumer(t, consumer);
  const readings = page.getByRole("table", {
    name: "Daily rooftop solar readings",
  });
  const rows = readings.getByRole("row");
  await readings.getByRole("button", { name: "Sort by Energy (kWh)" }).click();
  await expect(rows.nth(1).getByRole("cell", { name: "136" })).toBeVisible();

  await page.evaluate(() => {
    const hostButton = document.createElement("button");
    hostButton.className = "wb-btn";
    hostButton.textContent = "Host button";
    document.body.prepend(hostButton);
  });
  await page.locator("#table").evaluate((root) => {
    root.setAttribute("data-analytics-ui", "dark");
  });
  const hostButton = page.getByRole("button", { name: "Host button" });
  await expect(hostButton).toHaveCSS("border-top-style", "outset");
  await expect(hostButton).toHaveCSS("color-scheme", "normal");
  await readings
    .getByRole("button", { name: "Filter Date", exact: true })
    .click();
  const filter = page.getByRole("dialog", { name: "Filter rows" });
  const openCalendar = filter.getByRole("button", { name: "Choose Date date" });
  await openCalendar.press("Enter");
  const calendar = page.getByRole("dialog", { name: "Choose Date date" });
  await expect(calendar).toHaveCSS("background-color", "rgb(35, 35, 35)");
  await expect(calendar).toHaveCSS("color-scheme", "dark");
  await calendar.getByRole("button", { name: /June 4, 2026/ }).click();
  await expect(openCalendar).toBeFocused();
  await filter.getByRole("button", { name: "Apply filter" }).click();
  await expect(rows).toHaveCount(4);
  const first = rows.nth(1);
  const date = first.getByRole("cell", { name: "2026-06-04" });
  await page.getByRole("button", { name: "Select table cells" }).press("Enter");
  await expect(date).toBeFocused();
  await date.press("ArrowRight");
  await expect(first.getByRole("cell", { name: "Market" })).toBeFocused();
});

test("packed Workbench core loads local runs without Databricks", async (t) => {
  const cwd = await standaloneConsumer(
    t,
    ["workbench-core"],
    ["service-contracts"],
  );
  assert.doesNotMatch(
    productionGraph(cwd),
    /"@effective-analytics\/databricks-/,
  );
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import assert from "node:assert/strict";
    import { Schema } from "effect";
    import { JobRunId, JobRunIdFromString } from "@effective-analytics/workbench-core/contracts";
    import { make } from "@effective-analytics/workbench-core/local-runs";
    assert.equal(typeof make, "function");
    assert.equal(Schema.decodeUnknownSync(JobRunIdFromString)("17"), JobRunId.make(17));
  `,
    ],
    { cwd, stdio: "inherit" },
  );
});

test("external applications can use the packed workbench modules", async (t) => {
  const consumer = await mkdtemp(join(tmpdir(), "workbench-consumer-"));
  t.after(() => rm(consumer, { recursive: true, force: true }));
  await cp(new URL("./browser/", import.meta.url), consumer, {
    recursive: true,
  });
  await installPacked(consumer, [
    "query",
    "ui-controls",
    "table",
    "workbench-collaboration",
    "service-contracts",
    "workbench-core",
    "databricks-workspace",
    "databricks-lakebase",
    "workbench-ui",
  ]);
  await t.test("runs the packed report in Node", async () => {
    await copyFile(
      new URL("./external-report.mjs", import.meta.url),
      join(consumer, "app.mjs"),
    );
    const result = execFileSync(process.execPath, ["app.mjs"], {
      cwd: consumer,
      encoding: "utf8",
    });
    assert.deepEqual(JSON.parse(result), { category: "bulk", remaining: 20 });
  });

  await t.test(
    "typechecks, bundles and submits a run in the browser",
    async (t) => {
      execFileSync(resolve("node_modules/.bin/tsc"), ["-p", "tsconfig.json"], {
        cwd: consumer,
        stdio: "inherit",
      });

      const { page, url } = await openConsumer(t, consumer);
      await page.route("**/reports/result", (route) => {
        const { id } = route.request().postDataJSON();
        return route.fulfill({ json: [{ label: `Report for ${id}` }] });
      });
      const hostCard = page.locator("#host-card");
      await expect(hostCard).toHaveCSS(
        "background-color",
        "rgb(255, 105, 180)",
      );
      await expect(hostCard).toHaveCSS("border-top-width", "0px");
      const hostTabs = page.locator("#host-tabs");
      await expect(hostTabs).toHaveCSS("display", "block");
      await expect(hostTabs.getByText("Host tab")).toHaveCSS(
        "font-weight",
        "400",
      );
      const card = page.locator(".wb-card").first();
      await expect(card).toHaveCSS("background-color", "rgb(255, 255, 255)");
      await expect(card).toHaveCSS("border-top-color", "rgb(233, 232, 229)");
      const workbench = page.locator("#app");
      await workbench.evaluate((root) =>
        root.setAttribute("data-analytics-ui", "dark"),
      );
      await expect(card).toHaveCSS("background-color", "rgb(35, 35, 35)");
      await expect(card).toHaveCSS("border-top-color", "rgb(48, 48, 48)");
      await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
      await expect(hostCard).toHaveCSS(
        "background-color",
        "rgb(255, 105, 180)",
      );
      await page.getByLabel("Category").focus();
      await page.keyboard.press("Tab");
      const submit = page.getByRole("button", { name: "Start run" });
      await expect(submit).toBeFocused();
      await expect(submit).toHaveCSS("outline-color", "rgb(121, 164, 255)");
      await expect(submit).toHaveCSS("outline-style", "solid");
      const reportRequest = page.waitForRequest("**/reports/result");
      await page.getByRole("link", { name: "stock", exact: true }).click();
      assert.deepEqual((await reportRequest).postDataJSON(), { id: "stock" });
      await expect(page.getByText("Report for stock")).toBeVisible();
      await expect(
        page.getByRole("link", { name: "stock", exact: true }),
      ).toBeVisible();

      const category = page.getByLabel("Category");
      const failedRequestId = async () => {
        const failure = await page.getByRole("alert").innerText();
        const id = /^Request ([a-f0-9-]{36}) failed$/.exec(failure)?.[1];
        assert.ok(id, failure);
        return id;
      };
      await category.fill("bulk");
      await submit.click();
      const id = await failedRequestId();

      await submit.click();
      const firstRun = url + "runs/bulk-" + id;
      await expect(page).toHaveURL(firstRun);
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(submit).toBeEnabled();

      await submit.click();
      await expect(page).not.toHaveURL(firstRun);
      assert.match(
        new URL(page.url()).pathname,
        /^\/runs\/bulk-[a-f0-9-]{36}$/,
      );

      const previousRun = page.url();
      await category.fill("boxed");
      await submit.click();
      const boxedId = await failedRequestId();
      await category.fill("bulk");
      await expect(page.getByRole("alert")).toHaveCount(0);
      await submit.click();
      await expect(page).not.toHaveURL(previousRun);
      const edited = new URL(page.url()).pathname;
      assert.match(edited, /^\/runs\/bulk-[a-f0-9-]{36}$/);
      assert.notEqual(edited, "/runs/bulk-" + boxedId);
      await category.fill("boxed");
      await submit.click();
      await expect(page).toHaveURL(url + "runs/boxed-" + boxedId);
      await expect(page.getByText(`Report for boxed-${boxedId}`)).toBeVisible();
    },
  );

  await t.test(
    "the published quickstart builds and adapts to its container",
    async (t) => {
      const root = join(consumer, "quickstart");
      const readme = await readFile(
        join(
          consumer,
          "node_modules/@effective-analytics/workbench-ui/README.md",
        ),
        "utf8",
      );
      const example = (language) => {
        const code = readme.split("```" + language + "\n")[1]?.split("```")[0];
        assert.ok(code, "Missing quickstart " + language);
        return code;
      };
      await mkdir(root);
      await writeFile(join(root, "index.html"), example("html"));
      await writeFile(join(root, "app.ts"), example("ts"));
      await writeFile(join(root, "styles.d.ts"), 'declare module "*.css";');
      await writeFile(
        join(root, "tsconfig.json"),
        JSON.stringify({
          extends: "../tsconfig.json",
          include: ["*.ts"],
        }),
      );
      execFileSync(resolve("node_modules/.bin/tsc"), ["-p", root], {
        stdio: "inherit",
      });
      const { page } = await openConsumer(t, root);
      await expect(page.getByRole("main")).toHaveCount(1);
      await expect(page.locator(".wb-metric-value")).toHaveText(["47", "4"]);
      const chart = page.getByRole("img", { name: "Restock quantity by bin" });
      const table = page.getByRole("table", { name: "Bin stock levels" });
      await expect(table).toBeVisible();
      assert.ok((await chart.boundingBox()).x < (await table.boundingBox()).x);
      await page.locator("html").evaluate((el) => el.classList.add("dark"));
      await expect(page.locator("body")).toHaveCSS(
        "background-color",
        "rgb(25, 25, 25)",
      );
      // Narrow the embed without changing the viewport.
      await page.locator("#root").evaluate((el) => {
        el.style.width = "360px";
      });
      assert.ok((await chart.boundingBox()).y < (await table.boundingBox()).y);
      const ticks = page.locator(".wb-chart-tick");
      assert.ok(
        await ticks
          .first()
          .evaluate(
            (el) =>
              parseFloat(getComputedStyle(el).fontSize) * el.getScreenCTM().a >=
              12,
          ),
      );
      await page.setViewportSize({ width: 320, height: 740 });
      await page
        .locator("#root")
        .evaluate((el) => el.style.removeProperty("width"));
      await assertFitsPage(page);
    },
  );

  await t.test("field errors use the standalone controls theme", async (t) => {
    const root = join(consumer, "controls");
    await cp(new URL("./styles/", import.meta.url), root, { recursive: true });
    await writeFile(
      join(root, "styles.css"),
      '@import "@effective-analytics/ui-controls/styles.css";',
    );
    const { page } = await openConsumer(t, root);
    const date = page.getByLabel("Stock date", { exact: true });
    await date.fill("");
    await expect(date).toHaveAccessibleDescription("Enter a stock date.");
    await page.locator("#app").evaluate((root) => {
      root.style.setProperty("--wb-danger", "teal");
    });
    const error = page.getByText("Enter a stock date.", { exact: true });
    await expect(error).toHaveCSS("color", "rgb(0, 128, 128)");
    await date.fill("2026-03-16");
    await expect(date).toHaveAccessibleDescription("");
    await expect(error).toHaveCount(0);
  });

  await t.test(
    "the warehouse example filters and compares stock",
    async (t) => {
      const root = join(consumer, "warehouse");
      await cp(
        join(
          consumer,
          "node_modules/@effective-analytics/workbench-ui/examples/warehouse",
        ),
        root,
        { recursive: true },
      );
      await writeFile(join(root, "styles.d.ts"), 'declare module "*.css";');
      await writeFile(
        join(root, "tsconfig.json"),
        JSON.stringify({
          extends: "../tsconfig.json",
          include: ["*.ts"],
        }),
      );
      execFileSync(resolve("node_modules/.bin/tsc"), ["-p", root], {
        stdio: "inherit",
      });
      const { page } = await openConsumer(t, root);
      await page.setViewportSize({ width: 390, height: 844 });
      const picker = page.getByRole("combobox", {
        name: "Warehouse",
        exact: true,
      });
      const reading = page.getByRole("slider", {
        name: "Inspect Available and target pallets",
      });
      await expect(page.locator(".wb-metric-value")).toHaveText("1.75");
      await expect(reading).toHaveAttribute(
        "aria-valuetext",
        /Available: 0\.05, Target: 2/,
      );
      await reading.focus();
      await reading.press("ArrowRight");
      await expect(page.getByRole("tooltip")).toContainText(
        "Available: 0.1, Target: 2",
      );
      await picker.press("Enter");
      const search = page.getByRole("combobox", { name: "Search Warehouse" });
      await expect(search).toBeFocused();
      await search.fill("south");
      await search.press("ArrowDown");
      await search.press("Enter");
      await expect(picker).toContainText("South depot");
      await expect(page.locator(".wb-metric-value")).toHaveText("2.5");
      await expect(page.locator(".wb-metric-change")).toHaveText(
        "+0.5 Favorable",
      );
      await page.getByText("View chart data", { exact: true }).click();
      const table = page.getByRole("table", {
        name: "Available and target pallets",
      });
      await expect(
        table.getByRole("row", { name: /2026-03-02/ }),
      ).toContainText("No data");
      await assertFitsPage(page);
    },
  );

  for (const tailwind of [false, true]) {
    await t.test(
      `embedded controls with ${tailwind ? "Tailwind" : "plain CSS"}`,
      async (t) => {
        const root = join(consumer, tailwind ? "tailwind" : "plain");
        await cp(new URL("./styles/", import.meta.url), root, {
          recursive: true,
        });
        await copyFile(
          join(consumer, "tsconfig.json"),
          join(root, "tsconfig.json"),
        );
        if (tailwind) {
          const { dependencies } = JSON.parse(
            await readFile(
              new URL(
                "../../apps/taxi-workbench/package.json",
                import.meta.url,
              ),
              "utf8",
            ),
          );
          await writeFile(
            join(root, "package.json"),
            JSON.stringify({
              private: true,
              type: "module",
              devDependencies: {
                "@tailwindcss/vite": dependencies["@tailwindcss/vite"],
                tailwindcss: dependencies.tailwindcss,
                vite: dependencies.vite,
              },
            }),
          );
          execFileSync("pnpm", ["install", "--ignore-workspace"], {
            cwd: root,
            stdio: "inherit",
          });
          await writeFile(
            join(root, "styles.css"),
            '@import "tailwindcss";\n@import "@effective-analytics/workbench-ui/styles.css";\n',
          );
        }
        execFileSync(
          resolve("node_modules/.bin/tsc"),
          ["-p", "tsconfig.json"],
          { cwd: root, stdio: "inherit" },
        );
        const { page } = await openConsumer(
          t,
          root,
          tailwind ? join(root, "vite.config.mjs") : false,
        );
        const host = page.getByRole("button", { name: "Host button" });
        await expect(host).toHaveCSS("background-color", "rgb(255, 105, 180)");
        if (tailwind) await expect(host).toHaveCSS("padding-top", "28px");
        else {
          await expect(page.locator("body")).toHaveCSS("margin", "8px");
          await expect(host).toHaveCSS("border-top-style", "outset");
        }
        await checkStyles(page);
        await checkControls(page);
        await checkDateRanges(page);
      },
    );
  }
  await t.test(
    "structural CSS keeps charts and tables usable without the theme",
    async (t) => {
      const root = join(consumer, "structure");
      await cp(new URL("./styles/", import.meta.url), root, {
        recursive: true,
      });
      await writeFile(
        join(root, "styles.css"),
        '@import "@effective-analytics/workbench-ui/structure.css";',
      );
      const { page } = await openConsumer(t, root);
      await expect(page.locator(".wb-chart-line")).not.toHaveCSS(
        "stroke",
        "none",
      );
      await expect(page.locator(".wb-table-scroll")).toHaveCSS(
        "overflow-x",
        "auto",
      );
      await expect(page.locator("caption")).toHaveCSS("position", "absolute");
      await expect(page.locator(".wb-metric")).toHaveCSS(
        "background-color",
        "rgba(0, 0, 0, 0)",
      );
      await expect(page.locator("html")).toHaveCSS("color-scheme", "normal");
    },
  );
});

async function assertFitsPage(page) {
  const [content, available] = await page
    .locator("html")
    .evaluate((el) => [el.scrollWidth, el.clientWidth]);
  assert.ok(
    content <= available,
    `Page needs ${content}px but has ${available}px`,
  );
}

async function checkStyles(page) {
  const root = page.locator("#app");
  const metric = page.locator(".wb-metric");
  await expect(metric).toHaveCSS("background-color", "rgb(35, 35, 35)");
  await expect(page.getByRole("heading", { name: "Controls" })).toHaveCSS(
    "color",
    "rgb(237, 237, 237)",
  );
  const chartLine = page.locator(".wb-chart-line");
  await expect(chartLine).toHaveCSS("stroke", "rgb(121, 164, 255)");
  await root.evaluate((el) => el.setAttribute("data-analytics-ui", "light"));
  await expect(chartLine).toHaveCSS("stroke", "rgb(36, 89, 211)");
  await expect(metric).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await root.evaluate((el) => {
    el.style.setProperty("--wb-surface", "teal");
    el.querySelector("section").setAttribute("data-analytics-ui", "");
  });
  await expect(metric).toHaveCSS("background-color", "rgb(0, 128, 128)");
  const nested = root.locator("section").first();
  await nested.evaluate((el) => el.setAttribute("data-analytics-ui", "dark"));
  await expect(nested).toHaveCSS("background-color", "rgb(25, 25, 25)");
  await expect(metric).toHaveCSS("background-color", "rgb(0, 128, 128)");
  await nested.evaluate((el) => el.removeAttribute("data-analytics-ui"));
  await root.evaluate((el) => {
    el.style.removeProperty("--wb-surface");
    el.setAttribute("data-analytics-ui", "dark");
  });
  await expect(metric).toHaveCSS("background-color", "rgb(35, 35, 35)");
  await root.evaluate((el) => {
    el.style.width = "240px";
  });
  const date = page.getByRole("textbox", { name: "Stock date" });
  assert.ok((await date.boundingBox()).width >= 150);
  assert.ok(await root.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await root.evaluate((el) => el.style.removeProperty("width"));
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await assertFitsPage(page);
    assert.ok(
      await metric.evaluate(
        (el) => el.clientWidth >= el.parentElement.clientWidth - 2,
      ),
    );
  }
}

async function checkControls(page) {
  const open = page.getByText("Open", { exact: true });
  const closed = page.getByText("Closed", { exact: true });
  await expect(open).toHaveCSS("background-color", "rgb(35, 35, 35)");
  await page.getByRole("radio", { name: "Open" }).press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Closed" })).toBeChecked();
  await expect(closed).toHaveCSS("background-color", "rgb(35, 35, 35)");
  await expect(open).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  const trigger = page.getByRole("button", { name: "Choose stock date" });
  await page.locator("#app").evaluate((el) => {
    el.style.setProperty("--wb-primary", "rebeccapurple");
    el.style.setProperty("--wb-accent", "rebeccapurple");
    el.style.setProperty("--wb-on-primary", "white");
  });
  await trigger.press("Enter");
  const calendar = page.getByRole("dialog", { name: "Choose stock date" });
  await expect(calendar).toHaveCSS("background-color", "rgb(35, 35, 35)");
  await expect(calendar).toHaveCSS("color-scheme", "dark");
  const firstDay = calendar.getByRole("button", { name: /March 15, 2026/ });
  await expect(firstDay).toBeFocused();
  await expect(firstDay).toHaveCSS("background-color", "rgb(102, 51, 153)");
  await expect(firstDay).toHaveCSS("outline-color", "rgb(255, 255, 255)");
  await firstDay.press("ArrowLeft");
  await expect(firstDay).toBeFocused();
  await firstDay.press("ArrowRight");
  const nextDay = calendar.getByRole("button", { name: /March 16, 2026/ });
  await expect(nextDay).toBeFocused();
  await nextDay.press("Enter");
  await expect(page.getByRole("textbox", { name: "Stock date" })).toHaveValue(
    "2026-03-16",
  );
  await expect(calendar).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await expect(nextDay).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
}

async function checkDateRanges(page) {
  const received = page.getByRole("button", { name: /^Received dates/ });
  const audit = page.getByRole("button", { name: /^Audit dates/ });
  const calendar = page.getByRole("dialog", {
    name: "Received dates",
    exact: true,
  });
  await received.press("Enter");
  await expect(calendar).toHaveCSS("background-color", "rgb(35, 35, 35)");
  const firstDay = calendar.getByRole("button", { name: /March 16, 2026/ });
  await expect(firstDay).toBeFocused();
  await expect(firstDay).toHaveCSS("background-color", "rgb(102, 51, 153)");
  await calendar.getByRole("button", { name: /March 24, 2026/ }).click();
  await calendar.getByRole("button", { name: /March 23, 2026/ }).click();
  await expect(received).toBeFocused();
  await expect(received).toContainText(/Mar 23\s*–\s*24, 2026/);
  await expect(audit).toContainText("From Feb 28, 2026");

  await audit.press("Enter");
  const editor = page.getByRole("dialog", { name: "Audit dates", exact: true });
  await expect(
    editor.getByRole("button", { name: /February 28, 2026/ }),
  ).toBeFocused();
  await expect(
    editor.getByRole("button", { name: /February 1, 2026/ }),
  ).toBeEnabled();
  await editor.getByRole("button", { name: "Type dates" }).click();
  const start = editor.getByRole("textbox", { name: "Start date" });
  const end = editor.getByRole("textbox", { name: "End date" });
  await expect(start).toBeFocused();
  await expect(start).toHaveValue("2026-02-28");
  await end.fill("2026-03-02");
  await editor.getByRole("button", { name: "Done" }).click();
  await expect(audit).toBeFocused();
  await expect(audit).toContainText(/Feb 28\s*–\s*Mar 2, 2026/);
  await expect(received).toContainText(/Mar 23\s*–\s*24, 2026/);
}
