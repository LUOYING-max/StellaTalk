import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test("消息与联系人添加图标透明且适配各主题，保留触控区与键盘操作", async ({
  page,
}) => {
  await mkdir("artifacts/chat-add-button", { recursive: true });
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto("/chats");

  for (const [label, theme] of [
    ["浅色", "light"],
    ["深色", "dark"],
    ["星空", "starry"],
    ["樱花", "sakura"],
  ]) {
    await page.setViewportSize({ width: 1366, height: 900 });
    await page
      .locator(".sidebar")
      .getByRole("button", { name: "切换主题", exact: true })
      .click();
    await page
      .getByRole("group", { name: "主题", exact: true })
      .getByRole("button", { name: label, exact: true })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme!);

    for (const width of [390, 768, 1366]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      const button = page.locator(
        width === 390 ? ".mobile-new-chat" : ".new-conversation",
      );
      await expect(button).toBeVisible();
      const state = await button.evaluate((element) => {
        const style = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        const icon = element.querySelector("svg")!.getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.x + box.width / 2,
          box.y + box.height / 2,
        );
        return {
          background: style.backgroundColor,
          foreground: style.color,
          expectedForeground: getComputedStyle(document.documentElement).color,
          width: box.width,
          height: box.height,
          iconOffsetX: Math.abs(
            icon.x + icon.width / 2 - box.x - box.width / 2,
          ),
          iconOffsetY: Math.abs(
            icon.y + icon.height / 2 - box.y - box.height / 2,
          ),
          receivesClick: hit !== null && element.contains(hit),
          documentWidth: document.documentElement.scrollWidth,
        };
      });
      expect(state.background).toBe("rgba(0, 0, 0, 0)");
      expect(state.foreground).toBe(state.expectedForeground);
      expect(state.width).toBeGreaterThanOrEqual(44);
      expect(state.height).toBeGreaterThanOrEqual(44);
      expect(state.iconOffsetX).toBeLessThanOrEqual(1);
      expect(state.iconOffsetY).toBeLessThanOrEqual(1);
      expect(state.receivesClick).toBe(true);
      expect(state.documentWidth).toBeLessThanOrEqual(width + 1);
      await page.screenshot({
        path: `artifacts/chat-add-button/messages-${theme}-${width}.png`,
      });
      await button.click();
      const dialog = page.getByRole("dialog", {
        name: "新建聊天",
        exact: true,
      });
      await expect(dialog).toBeVisible();
      await dialog
        .getByRole("button", { name: "关闭弹窗", exact: true })
        .click();

      if (width === 390) {
        const navigation = page.getByRole("navigation", { name: "移动端导航" });
        await navigation
          .getByRole("link", { name: "联系人", exact: true })
          .click();
        await expect(page.locator(".contacts-area")).toBeVisible();
        await expect(button).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
        await page.screenshot({
          path: `artifacts/chat-add-button/contacts-${theme}-${width}.png`,
        });
        await button.click();
        await expect(dialog).toBeVisible();
        await dialog
          .getByRole("button", { name: "关闭弹窗", exact: true })
          .click();
        await navigation
          .getByRole("link", { name: "消息", exact: true })
          .click();
      }
    }
  }

  const desktopButton = page.locator(".new-conversation");
  await page.keyboard.press("Tab");
  await desktopButton.focus();
  await expect(desktopButton).toHaveCSS("outline-style", "solid");
  await expect(desktopButton).toHaveCSS("outline-width", "2px");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "新建聊天", exact: true }),
  ).toBeVisible();
});
