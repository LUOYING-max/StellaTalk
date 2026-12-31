import { test, expect } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test("各页面移除共享返回栏，浏览器系统返回仍保留", async ({ page }) => {
  await mockWorkspaceAccount(page);
  await page.route("**/api/v1/announcements?**", (route) =>
    route.fulfill({
      json: {
        data: {
          items: [],
          total: 0,
          page: 0,
          totalPages: 0,
          unreadCount: 0,
        },
      },
    }),
  );
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/settings/data");
    await expect(
      page.getByRole("navigation", { name: "设置分类" }),
    ).toBeVisible();
    for (const [path, heading] of [
      ["/announcements", "系统公告"],
      ["/settings/connections", "AI 连接"],
      ["/tasks", "定时任务"],
    ]) {
      await page.goto(path!);
      await expect(page.locator("main h1").first()).toContainText(heading!);
      await expect(page.locator(".topbar")).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "返回上一级", exact: true }),
      ).toHaveCount(0);
      await page.evaluate(
        (theme) => {
          document.documentElement.dataset.theme = theme;
        },
        width === 320 ? "dark" : "light",
      );
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: `artifacts/page-chrome/${path!.split("/").at(-1)}-${width}.png`,
      });
      await page.goBack();
      await expect(page).toHaveURL(/\/settings\/data$/);
      await expect(
        page.getByRole("navigation", { name: "设置分类" }),
      ).toBeVisible();
    }
  }
});
