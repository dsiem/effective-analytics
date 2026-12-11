import { expectSinglePopupFrame, expectUncovered } from "./layout";
import { openPickupDateFields } from "./pickup-dates";
import { expect, test } from "@playwright/test";

const lightCanvas = "rgb(247, 247, 247)";
const darkCanvas = "rgb(25, 25, 25)";
const themeKey = "databricks-effect-app.theme.v1";

test.beforeEach(async ({ page }) => {
  // Theme behavior is independent of warehouse connectivity.
  await page.route("**/api/**", (route) =>
    route.fulfill({ status: 503, json: { message: "Offline theme review" } }),
  );
});

test("theme menu supports keyboard selection, navigation, persistence and prepaint @webkit", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/trips");
  const system = page.getByRole("button", {
    name: "Theme: System",
    exact: true,
  });
  await expect(system).toBeVisible();
  await expect(page.locator("body")).toHaveCSS("background-color", lightCanvas);
  await system.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio")).toHaveText([
    "Dark",
    "Light",
    "System",
  ]);
  await expect(page.getByRole("menuitemradio", { name: "Dark" })).toBeFocused();
  await expectSinglePopupFrame(page.getByRole("menu"));
  await page.keyboard.press("Escape");
  await expect(system).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: "Dark" })).toBeFocused();
  await expect(
    page.getByRole("menuitemradio", { name: "System", checked: true }),
  ).toBeVisible();
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  const dark = page.getByRole("button", { name: "Theme: Dark", exact: true });
  await expect(dark).toBeFocused();
  await expect(page.locator("body")).toHaveCSS("background-color", darkCanvas);
  const fields = await openPickupDateFields(page);
  await expect(fields.getByLabel("Pickup start date")).toHaveCSS(
    "color-scheme",
    "dark",
  );
  await fields.getByRole("button", { name: "Done" }).click();
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    "content",
    "#191919",
  );
  await page.getByRole("link", { name: "Trip overview", exact: true }).click();
  await expect(dark).toBeVisible();
  await page.reload();
  await expect(dark).toBeVisible();
  await expect(page.locator("body")).toHaveCSS("background-color", darkCanvas);

  // Stop the application bundle: the saved theme must already be set by the head script.
  await page.route("**/assets/index-*.js", (route) => route.abort());
  await page.reload();
  await expect(page.locator("#root")).toBeEmpty();
  await expect(page.locator("body")).toHaveCSS("background-color", darkCanvas);
});

test("the app's saved theme applies before paint and updates under the same key", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript((key) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, "Dark");
  }, themeKey);
  const bundle = "**/assets/index-*.js";
  await page.route(bundle, (route) => route.abort());
  await page.goto("/");
  await expect(page.locator("#root")).toBeEmpty();
  await expect(page.locator("body")).toHaveCSS("background-color", darkCanvas);

  await page.unroute(bundle);
  await page.reload();
  await page.getByRole("button", { name: "Theme: Dark", exact: true }).click();
  expect(
    await page.evaluate((key) => localStorage.getItem(key), themeKey),
  ).toBe("Dark");
  await page.getByRole("menuitemradio", { name: "Light", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Theme: Light", exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), themeKey))
    .toBe("Light");

  await page.route(bundle, (route) => route.abort());
  await page.reload();
  await expect(page.locator("#root")).toBeEmpty();
  await expect(page.locator("body")).toHaveCSS("background-color", lightCanvas);
  await page.unroute(bundle);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Theme: Light", exact: true }),
  ).toBeVisible();
});

test("System follows appearance changes while explicit choices override them", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const system = page.getByRole("button", {
    name: "Theme: System",
    exact: true,
  });
  await expect(system).toBeVisible();
  await expect(page.locator("body")).toHaveCSS("background-color", darkCanvas);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("body")).toHaveCSS("background-color", lightCanvas);
  await system.click();
  await page.getByRole("menuitemradio", { name: "Light", exact: true }).click();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(
    page.getByRole("button", { name: "Theme: Light", exact: true }),
  ).toBeVisible();
  await expect(page.locator("body")).toHaveCSS("background-color", lightCanvas);
  await page.reload();
  await page.getByRole("button", { name: "Theme: Light", exact: true }).click();
  await page
    .getByRole("menuitemradio", { name: "System", exact: true })
    .click();
  await expect(system).toBeFocused();
  await expect(page.locator("body")).toHaveCSS("background-color", darkCanvas);
});

for (const storage of ["invalid", "blocked"] as const) {
  test(`${storage} storage falls back to System and still permits switching`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.addInitScript(
      ({ storage, themeKey }) => {
        if (storage === "invalid") localStorage.setItem(themeKey, "invalid");
        else {
          for (const method of ["getItem", "setItem"]) {
            Object.defineProperty(Storage.prototype, method, {
              value: () => {
                throw new Error("Storage blocked");
              },
            });
          }
        }
      },
      { storage, themeKey },
    );
    await page.goto("/");
    await page
      .getByRole("button", { name: "Theme: System", exact: true })
      .click();
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      darkCanvas,
    );
    await page
      .getByRole("menuitemradio", { name: "Light", exact: true })
      .click();
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      lightCanvas,
    );
  });
}

test("Appearance stays in the header when the desktop sidebar collapses", async ({
  page,
}) => {
  await page.goto("/trips");
  const theme = page.getByRole("button", {
    name: "Theme: System",
    exact: true,
  });
  await expect(theme).toHaveCount(1);
  await expect(
    page
      .locator("header")
      .getByRole("button", { name: "Theme: System", exact: true }),
  ).toHaveText("");
  await expect(theme).toHaveAttribute("title", "Appearance: System");
  await page
    .getByRole("button", { name: "Collapse sidebar", exact: true })
    .click();
  await expect(theme).toBeVisible();
  await theme.click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeFocused();
  const triggerBox = (await theme.boundingBox())!;
  const menuBox = (await menu.boundingBox())!;
  expect(menuBox.y).toBeGreaterThanOrEqual(triggerBox.y + triggerBox.height);
  await page.keyboard.press("Escape");
  await expect(theme).toBeFocused();
});

test("mobile Appearance sits beside the drawer close button and dismisses first @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/trips");
  const drawer = page.getByRole("dialog", { name: "Sidebar", exact: true });
  const theme = page.getByRole("button", {
    name: "Theme: System",
    exact: true,
  });
  await expect(drawer).toHaveCount(0);
  await expect(theme).toHaveCount(0);
  const opener = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  await opener.click();
  await expect(
    drawer.getByRole("button", { name: "Theme: System" }),
  ).toBeVisible();
  const close = drawer.getByRole("button", { name: "Close navigation" });
  const themeBox = (await theme.boundingBox())!;
  const closeBox = (await close.boundingBox())!;
  await expectUncovered(theme);
  await expectUncovered(close);
  expect(themeBox.x).toBeLessThan(closeBox.x);
  expect(Math.abs(themeBox.y - closeBox.y)).toBeLessThan(closeBox.height / 2);
  await theme.click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeFocused();
  await expectUncovered(menu);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(theme).toBeFocused();
  await theme.click();
  await page.getByRole("menuitemradio", { name: "Dark", exact: true }).click();
  const dark = page.getByRole("button", { name: "Theme: Dark", exact: true });
  await expect(dark).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(opener).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(dark).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dark).toHaveCount(0);
  await opener.click();
  await expect(dark).toBeVisible();
});
