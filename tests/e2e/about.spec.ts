import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
  await mkdir(".cache", { recursive: true });
});

test("关于卡片与独立页面适配四种主题，协议可返回关于页", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  for (const [label, theme] of [
    ["浅色", "light"],
    ["深色", "dark"],
    ["星空", "starry"],
    ["樱花", "sakura"],
  ]) {
    await page.goto("/settings/data?section=appearance");
    await page.getByRole("radio", { name: label, exact: true }).check();
    await page.getByRole("button", { name: "返回设置", exact: true }).click();
    await page.getByRole("link", { name: /关于樱绊/ }).click();
    await expect(page).toHaveURL(/\/settings\/about$/);
    await expect(
      page.getByRole("heading", { name: "关于樱绊", exact: true }),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(page.locator(".about-logo")).toBeVisible();
    await page.mouse.move(0, 0);
    expect(
      await page
        .locator(".about-logo")
        .evaluate((image: HTMLImageElement) => image.naturalWidth > 0),
    ).toBe(true);
    await page.screenshot({
      path: `.cache/about-${theme}-390.png`,
      animations: "disabled",
    });
    await page.getByRole("link", { name: "Apache License 2.0" }).scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `.cache/about-${theme}-390-footer.png`,
      animations: "disabled",
    });
    expect(
      await page
        .locator("#main-content")
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
  }
  await page.getByRole("link", { name: "隐私政策", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "返回关于樱绊", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "返回关于樱绊", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/about$/);
  expect(errors).toEqual([]);
});

for (const width of [320, 1366]) {
  test(`关于页窄屏与桌面布局 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/settings/about");
    await expect(
      page.getByRole("heading", { name: "关于樱绊", exact: true }),
    ).toBeVisible();
    await page.locator(".about-registration").scrollIntoViewIfNeeded();
    expect(
      await page
        .locator("#main-content")
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
    await page.screenshot({
      path: `.cache/about-${width}.png`,
      animations: "disabled",
    });
    await page.getByRole("button", { name: "返回设置", exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/data$/);
  });
}
