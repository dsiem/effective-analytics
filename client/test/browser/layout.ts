import { expect, type Locator, type Page } from "@playwright/test";

export async function fitsViewport(page: Page) {
  // Ignore sub-character rounding, but catch layouts that need sideways scrolling.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const root = document.documentElement;
          return (
            (root.scrollWidth - root.clientWidth) /
            parseFloat(getComputedStyle(root).fontSize)
          );
        }),
      { message: "Horizontal page overflow in em" },
    )
    .toBeLessThan(0.5);
}

// Intersection alone misses sticky bars and overlays painted over the target.
// A Playwright click would scroll it into view and hide the regression.
export async function expectUncovered(target: Locator) {
  await expect(target).toBeInViewport({ ratio: 0.95 });
  await expect
    .poll(
      () =>
        target.evaluate((element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return element.contains(
            document.elementFromPoint(x + width / 2, y + height / 2),
          );
        }),
      { message: `${target.toString()} should be unobstructed` },
    )
    .toBe(true);
}
