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

test("external applications can use the packed workbench modules", async (t) => {
  const consumer = await mkdtemp(join(tmpdir(), "workbench-consumer-"));
  t.after(() => rm(consumer, { recursive: true, force: true }));
  // Use the completed build while the server smoke test reads the same files.
  for (const name of ["workbench-core", "workbench-ui"]) {
    execFileSync("pnpm", [
      "--filter",
      "@dsiem/" + name,
      "pack",
      "--ignore-scripts",
      "--out",
      join(consumer, name + ".tgz"),
    ]);
  }
  await cp(new URL("./browser/", import.meta.url), consumer, {
    recursive: true,
  });
  await writeFile(
    join(consumer, "pnpm-workspace.yaml"),
    'overrides:\n  "@dsiem/workbench-core": file:./workbench-core.tgz\n',
  );
  execFileSync("pnpm", ["install", "--strict-peer-dependencies"], {
    cwd: consumer,
    stdio: "inherit",
  });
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
        root.setAttribute("data-workbench", "dark"),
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
      await page.getByRole("link", { name: "Warehouse stock" }).click();
      await expect(page.getByText("stock: 20 units (bulk)")).toBeVisible();
      await expect(
        page.getByRole("link", { name: "Warehouse stock" }),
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
      await expect(
        page.getByText(`boxed-${boxedId}: 20 units (bulk)`),
      ).toBeVisible();
    },
  );

  await t.test(
    "the published quickstart builds and adapts to its container",
    async (t) => {
      const root = join(consumer, "quickstart");
      const readme = await readFile(
        join(consumer, "node_modules/@dsiem/workbench-ui/README.md"),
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

  for (const tailwind of [false, true]) {
    await t.test(
      `inventory report and controls with ${tailwind ? "Tailwind" : "plain CSS"}`,
      async (t) => {
        const root = join(consumer, tailwind ? "tailwind" : "plain");
        await cp(new URL("./inventory/", import.meta.url), root, {
          recursive: true,
        });
        await copyFile(
          join(consumer, "tsconfig.json"),
          join(root, "tsconfig.json"),
        );
        if (tailwind) {
          const { dependencies } = JSON.parse(
            await readFile(
              new URL("../../package.json", import.meta.url),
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
            '@import "tailwindcss";\n@import "@dsiem/workbench-ui/styles.css";\n',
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
        await checkReport(page);
        await checkFilters(page);
        await checkDateRanges(page);
        if (!tailwind) {
          await page.goto(page.url() + "?workspace");
          await expect(
            page.getByRole("navigation", { name: "Main navigation" }),
          ).toHaveCSS("display", "flex");
          await expect(page.getByRole("main")).toHaveCount(1);
          await page.getByRole("button", { name: "Theme: System" }).click();
          const dark = page.getByRole("menuitemradio", { name: "Dark" });
          await expect(dark).toBeVisible();
          await dark.click();
          await expect(page.locator(".wb-metric")).toHaveCSS(
            "background-color",
            "rgb(35, 35, 35)",
          );
          await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
        }
      },
    );
  }
  await t.test(
    "structural CSS keeps charts and tables usable without the theme",
    async (t) => {
      const root = join(consumer, "structure");
      await cp(new URL("./inventory/", import.meta.url), root, {
        recursive: true,
      });
      await writeFile(
        join(root, "styles.css"),
        '@import "@dsiem/workbench-ui/structure.css";',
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

async function checkReport(page) {
  const root = page.locator("#app");
  const metric = page.locator(".wb-metric");
  await expect(metric).toHaveCSS("background-color", "rgb(35, 35, 35)");
  await expect(page.getByRole("heading", { name: "Replenishment" })).toHaveCSS(
    "color",
    "rgb(237, 237, 237)",
  );
  await expect(page.locator(".wb-chart-line")).toHaveCSS(
    "stroke",
    "rgb(149, 163, 255)",
  );
  await root.evaluate((el) => el.setAttribute("data-workbench", "light"));
  await expect(metric).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await root.evaluate((el) => {
    el.style.setProperty("--wb-surface", "teal");
    el.querySelector("section").setAttribute("data-workbench", "");
  });
  await expect(metric).toHaveCSS("background-color", "rgb(0, 128, 128)");
  const nested = root.locator("section").first();
  await nested.evaluate((el) => el.setAttribute("data-workbench", "dark"));
  await expect(nested).toHaveCSS("background-color", "rgb(25, 25, 25)");
  await expect(metric).toHaveCSS("background-color", "rgb(0, 128, 128)");
  await nested.evaluate((el) => el.removeAttribute("data-workbench"));
  await root.evaluate((el) => {
    el.style.removeProperty("--wb-surface");
    el.setAttribute("data-workbench", "dark");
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

async function checkFilters(page) {
  const form = page.getByRole("form", { name: "Inventory filters" });
  const open = form.getByRole("radio", { name: "Open" });
  const closed = form.getByRole("radio", { name: "Closed" });
  await expect(open).toHaveCSS("background-color", "rgb(35, 35, 35)");
  await open.press("ArrowRight");
  await expect(closed).toBeChecked();
  await expect(closed).toHaveCSS("background-color", "rgb(35, 35, 35)");
  await expect(open).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  const bin = form.getByRole("textbox", { name: "Storage bin" });
  await bin.fill("A1");
  await expect(bin).toHaveValue("A1");
  const trigger = form.getByRole("button", { name: "Choose stock date" });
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
  await expect(form.getByRole("textbox", { name: "Stock date" })).toHaveValue(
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
  await expect(calendar.getByRole("gridcell", { selected: true })).toHaveCount(
    5,
  );
  await expect(
    calendar.getByRole("button", { name: /March 14, 2026/ }),
  ).toBeDisabled();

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
