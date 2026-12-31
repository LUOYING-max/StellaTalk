import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
});

const sizes = [
  { value: "compact", label: "紧凑" },
  { value: "standard", label: "标准" },
  { value: "comfortable", label: "宽松" },
] as const;

async function assertNoOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  const content = page.locator(".data-page");
  expect(
    await content.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
}

test("布局大小立即生效并在刷新后保留，支持手机窄屏与桌面", async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/data", { waitUntil: "domcontentloaded" });
  await page.locator(".appearance-panel > summary").click();
  const choices = page.getByRole("group", { name: "布局大小", exact: true });
  await expect(choices).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute(
    "data-layout-size",
    "compact",
  );
  await expect(
    choices.getByRole("radio", { name: "紧凑", exact: true }),
  ).toBeChecked();

  const fontSizes: number[] = [];
  for (const size of sizes) {
    const radio = choices.getByRole("radio", { name: size.label, exact: true });
    await radio.check();
    await expect(page.locator("html")).toHaveAttribute(
      "data-layout-size",
      size.value,
    );
    await expect(radio).toBeChecked();
    if (size.value !== "compact") {
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator("html")).toHaveAttribute(
        "data-layout-size",
        size.value,
      );
      await expect(radio).toBeChecked();
    }
    fontSizes.push(
      await page.evaluate(() =>
        parseFloat(getComputedStyle(document.body).fontSize),
      ),
    );
    await assertNoOverflow(page);
  }
  expect(fontSizes[0]).toBeLessThan(fontSizes[1]!);
  expect(fontSizes[1]).toBeLessThan(fontSizes[2]!);

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("html")).toHaveAttribute(
    "data-layout-size",
    "comfortable",
  );
  await expect(
    choices.getByRole("radio", { name: "宽松", exact: true }),
  ).toBeChecked();
  for (const width of [320, 768, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    await assertNoOverflow(page);
    for (const size of sizes) {
      await choices
        .getByRole("radio", { name: size.label, exact: true })
        .check();
      await expect(page.locator("html")).toHaveAttribute(
        "data-layout-size",
        size.value,
      );
      await assertNoOverflow(page);
    }
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await choices.getByRole("radio", { name: "标准", exact: true }).check();
  await expect(page.locator("html")).toHaveAttribute(
    "data-layout-size",
    "standard",
  );
  await page.evaluate(() =>
    window.dispatchEvent(new Event("stellatalk:profile")),
  );
  const profile = page.locator(".profile-drawer");
  await expect(profile).toBeVisible();
  const avatar = profile.locator(".profile-avatar-link .user-avatar");
  await expect(avatar).toHaveCSS("width", "76px");
  expect(
    await profile
      .locator("#profile-name")
      .evaluate((element) => parseFloat(getComputedStyle(element).fontSize)),
  ).toBeLessThanOrEqual(24);
  expect(
    await profile.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
});

test("手机紧凑、标准、宽松与深色外观视觉检查", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/data", { waitUntil: "domcontentloaded" });
  await page.locator(".appearance-panel > summary").click();
  const choices = page.getByRole("group", { name: "布局大小", exact: true });
  await expect(choices).toBeVisible();
  for (const size of sizes) {
    await choices.getByRole("radio", { name: size.label, exact: true }).check();
    await expect(page.locator("html")).toHaveAttribute(
      "data-layout-size",
      size.value,
    );
    await page.locator("#main-content").evaluate((element) => {
      element.scrollTop = 0;
    });
    await assertNoOverflow(page);
    await page.screenshot({
      path: `.cache/ui-settings-${size.value}.png`,
      animations: "disabled",
    });

    await page.evaluate(() =>
      window.dispatchEvent(new Event("stellatalk:profile")),
    );
    const profile = page.locator(".profile-drawer");
    await expect(profile).toBeVisible();
    await page.screenshot({
      path: `.cache/ui-profile-${size.value}.png`,
      animations: "disabled",
    });
    await page.keyboard.press("Escape");
    await expect(profile).toBeHidden();
  }
  await page.getByRole("radio", { name: "深色", exact: true }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.locator("#main-content").evaluate((element) => {
    element.scrollTop = 0;
  });
  await assertNoOverflow(page);
  await page.screenshot({
    path: ".cache/ui-settings-dark.png",
    animations: "disabled",
  });
});
