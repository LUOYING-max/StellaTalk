import { expect, test } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test("个人面板仅保留设置入口，退出登录先确认且取消保留会话", async ({
  page,
}) => {
  test.setTimeout(90000);
  await mockWorkspaceAccount(page);
  let logouts = 0;
  await page.route("**/api/v1/auth/logout", async (route) => {
    if (route.request().method() === "POST") logouts++;
    await route.fulfill({
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "*",
      },
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/chats", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".profile-entry")).toBeVisible({ timeout: 30000 });
  await page.locator(".profile-entry").click();
  const drawer = page.locator(".profile-drawer");
  await expect(drawer).toBeVisible();
  await expect(
    drawer.getByRole("button", { name: "退出登录", exact: true }),
  ).toHaveCount(0);
  await page.screenshot({ path: ".cache/profile-without-logout-mobile.png" });
  await drawer
    .locator(".profile-footer")
    .getByRole("link", { name: "设置", exact: true })
    .click();
  await expect(page).toHaveURL(/\/settings\/data$/);
  await expect(drawer).toHaveCount(0);
  const summary = page.locator(".logout-panel > summary");
  await summary.click();
  const dialog = page.getByRole("dialog", { name: "退出登录", exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("聊天记录和本机设置会保留");
  expect(logouts).toBe(0);
  await page.screenshot({ path: ".cache/logout-confirmation-mobile.png" });

  const cancel = dialog.getByRole("button", { name: "取消", exact: true });
  const confirm = dialog.getByRole("button", { name: "退出登录", exact: true });
  await cancel.focus();
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(confirm).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "关闭弹窗" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(summary).toBeFocused();
  expect(logouts).toBe(0);
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem("stellatalk:auth:session:v1"),
    ),
  ).toBe("local-workspace-ui-test");

  await summary.click();
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(summary).toBeFocused();
  expect(logouts).toBe(0);
  await page.setViewportSize({ width: 1365, height: 900 });
  await summary.click();
  await expect(dialog).toBeVisible();
  expect(logouts).toBe(0);
  await page.screenshot({ path: ".cache/logout-confirmation-desktop.png" });
  await dialog.getByRole("button", { name: "退出登录", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "樱绊永远都在" })).toBeVisible();
  expect(logouts).toBe(1);
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem("stellatalk:auth:session:v1"),
    ),
  ).toBeNull();
});
