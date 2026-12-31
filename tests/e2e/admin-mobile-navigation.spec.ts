import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";

for (const width of [320, 390, 1280]) {
  test(`后台${width}px分类与更多菜单易于操作且无溢出`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() =>
      sessionStorage.setItem(
        "stellatalk:admin:session:v1",
        JSON.stringify({
          accessToken: "layout-test",
          grantToken: "layout-grant",
          expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
          ownsAuthSession: true,
        }),
      ),
    );
    await page.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const headers = {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "*",
      };
      if (route.request().method() === "OPTIONS")
        return route.fulfill({ headers, status: 204 });
      let data: unknown = { items: [], total: 0, page: 0, size: 24 };
      if (path.endsWith("/admin/me"))
        data = {
          id: "layout-admin",
          username: "admin",
          displayName: "测试管理员",
          role: "super_admin",
        };
      if (path.endsWith("/admin/media/packs"))
        data = {
          items: [
            {
              id: "character-dusk-star",
              name: "暮星",
              imageCount: 10,
              stickerCount: 10,
            },
          ],
        };
      await route.fulfill({ headers, json: { data } });
    });
    await page.goto("/admin.html#/media");
    await expect(
      page.getByRole("heading", { name: "素材管理", exact: true }),
    ).toBeVisible();
    const tabs = page.getByRole("navigation", { name: "素材管理分类" });
    await expect(tabs.getByRole("button")).toHaveCount(4);
    await tabs.getByRole("button", { name: "聊天宠物", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "添加宠物", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "添加素材", exact: true }),
    ).toHaveCount(0);
    await expect(page.locator(".admin-media-controls")).toBeHidden();
    if (width < 760) {
      await expect(page.locator(".admin-bottom-nav > *")).toHaveCount(5);
      for (const item of await page.locator(".admin-bottom-nav > *").all()) {
        const box = await item.boundingBox();
        expect(box!.width).toBeGreaterThanOrEqual(44);
        expect(box!.height).toBeGreaterThanOrEqual(44);
      }
      await page
        .getByRole("button", { name: "更多管理功能", exact: true })
        .click();
      const menu = page.getByRole("dialog", {
        name: "更多管理功能",
        exact: true,
      });
      await expect(
        menu.getByRole("link", { name: "内容", exact: true }),
      ).toBeVisible();
      await expect(
        menu.getByRole("link", { name: "订阅", exact: true }),
      ).toBeVisible();
      await mkdir("artifacts/admin-mobile", { recursive: true });
      await page.screenshot({
        path: `artifacts/admin-mobile/more-${width}.png`,
        fullPage: true,
      });
      await menu.getByRole("button", { name: "关闭弹窗", exact: true }).click();
      await expect(menu).toHaveCount(0);
    }
    expect(
      await page
        .locator(".admin-app")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
    await mkdir("artifacts/admin-mobile", { recursive: true });
    await page.screenshot({
      path: `artifacts/admin-mobile/pets-${width}.png`,
      fullPage: true,
    });
    expect(errors).toEqual([]);
  });
}
