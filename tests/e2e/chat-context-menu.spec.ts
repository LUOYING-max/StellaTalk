import {
  test,
  expect,
  type CDPSession,
  type Locator,
  type Page,
} from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

async function seedMenuChats(page: Page, theme: "light" | "dark") {
  await mockWorkspaceAccount(page);
  await page.goto("/chats");
  await expect(page.locator(".chat-list-panel")).toBeVisible({
    timeout: 15_000,
  });
  await page.evaluate(async (selectedTheme) => {
    const dbPath = "/src/data/db/index.ts";
    const repositoryPath = "/src/data/repositories/index.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const { repository } = await import(/* @vite-ignore */ repositoryPath);
    const now = Date.now();
    const persona = {
      name: "菜单伙伴",
      avatar: "樱",
      description: "",
      systemPrompt: "菜单交互验证",
      connectionId: "",
      model: "",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: true,
      createdAt: now,
      updatedAt: now,
    };
    await db.personas.bulkPut(
      [0, 1, 2, 3].map((index) => ({
        ...persona,
        id: `menu-persona-${index}`,
      })),
    );
    await db.conversations.bulkPut(
      ["午后闲聊", "旅行计划", "菜单验收", "阅读记录"].map((title, index) => ({
        id: `menu-chat-${index}`,
        kind: "private",
        title,
        personaId: `menu-persona-${index}`,
        unread: index === 2,
        createdAt: now - index,
        lastMessageAt: now - index,
      })),
    );
    await repository.setSettings({ theme: selectedTheme });
    window.dispatchEvent(new Event("stellatalk:changed"));
  }, theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await expect(
    page.locator('.recent-main[href="/chats/menu-chat-2"]'),
  ).toBeVisible();
}

async function touchStart(session: CDPSession, target: Locator) {
  const bounds = await target.boundingBox();
  expect(bounds).not.toBeNull();
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [
      { x: bounds!.x + bounds!.width / 2, y: bounds!.y + bounds!.height / 2 },
    ],
  });
}

async function touchEnd(session: CDPSession) {
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
}

async function expectTextNotSelectable(target: Locator) {
  await expect(target).toHaveCSS("user-select", "none");
  const selected = await target.evaluate((element) => {
    const selection = window.getSelection()!;
    selection.selectAllChildren(element);
    const text = selection.toString();
    selection.removeAllRanges();
    return text;
  });
  expect(selected).toBe("");
}

for (const width of [320, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`${width}px ${theme} 长按气泡不闪退，标已读不导航且刷新保留`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await seedMenuChats(page, theme);
      const link = page.locator('.recent-main[href="/chats/menu-chat-2"]');
      const row = page.locator(".recent-row").filter({ has: link });
      await expectTextNotSelectable(link.locator("strong"));
      await expectTextNotSelectable(
        link.locator(".chat-row-details > span").first(),
      );
      const touch = await page.context().newCDPSession(page);
      await touch.send("Emulation.setTouchEmulationEnabled", {
        enabled: true,
        maxTouchPoints: 1,
      });
      await touchStart(touch, link);
      const menu = page.getByRole("menu", { name: "菜单验收的操作" });
      await expect(menu).toBeVisible();
      // Android may deliver its native long-press event to the new backdrop.
      await page.locator(".chat-context-backdrop").dispatchEvent("contextmenu");
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("menuitem")).toHaveText([
        "置顶",
        "标为已读",
        "删除",
      ]);
      for (const item of await menu.getByRole("menuitem").all())
        await expectTextNotSelectable(item);
      await expect(menu).toHaveAttribute("aria-orientation", "horizontal");
      const layout = await menu.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        const arrow = getComputedStyle(element, "::after");
        return {
          left: bounds.left,
          right: bounds.right,
          bottom: bounds.bottom,
          width: bounds.width,
          height: bounds.height,
          background: style.backgroundColor,
          color: style.color,
          arrowColor: arrow.borderTopColor,
          arrowSize: arrow.borderTopWidth,
          items: [...element.querySelectorAll("button")].map((button) => {
            const item = button.getBoundingClientRect();
            return {
              left: item.left,
              right: item.right,
              top: item.top,
              height: item.height,
            };
          }),
        };
      });
      const anchor = await link.boundingBox();
      expect(layout.left).toBeGreaterThanOrEqual(12);
      expect(layout.right).toBeLessThanOrEqual(width - 12);
      expect(layout.height).toBe(44);
      expect(layout.width).toBeLessThan(280);
      expect(layout.bottom + 8).toBeLessThanOrEqual(anchor!.y);
      expect(layout.background).toBe("rgb(75, 77, 80)");
      expect(layout.color).toBe("rgb(245, 245, 245)");
      expect(layout.arrowColor).toBe(layout.background);
      expect(layout.arrowSize).toBe("8px");
      for (const item of layout.items) {
        expect(item.top).toBe(layout.items[0]!.top);
        expect(item.height).toBeGreaterThanOrEqual(44);
      }
      expect(layout.items[0]!.right).toBeLessThanOrEqual(layout.items[1]!.left);
      expect(layout.items[1]!.right).toBeLessThanOrEqual(layout.items[2]!.left);
      // Keep holding beyond the native long-press selection threshold.
      await page.waitForTimeout(650);
      await touchEnd(touch);
      // Native touch release may dispatch a compatibility click on the new backdrop.
      await page.waitForTimeout(350);
      await expect(menu).toBeVisible();
      expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
        "",
      );
      await expect(page).toHaveURL(/\/chats$/);
      await page.screenshot({
        path: `.cache/chat-context-menu-${width}-${theme}.png`,
        animations: "disabled",
      });
      await touchStart(
        touch,
        menu.getByRole("menuitem", { name: "标为已读", exact: true }),
      );
      await touchEnd(touch);
      await expect(menu).toHaveCount(0);
      await expect(row.getByLabel("未读消息", { exact: true })).toHaveCount(0);
      await expect(page).toHaveURL(/\/chats$/);
      await page.reload();
      await expect(link).toBeVisible();
      await expect(row.getByLabel("未读消息", { exact: true })).toHaveCount(0);
      const search = page.getByRole("searchbox", { name: "搜索对话" });
      await search.fill("菜单");
      const selectedSearch = await search.evaluate((element) => {
        const input = element as HTMLInputElement;
        input.select();
        return input.value.slice(input.selectionStart!, input.selectionEnd!);
      });
      expect(selectedSearch).toBe("菜单");
      await expect(link).toBeVisible();
    });
  }
}

test("桌面右键和键盘可置顶/取消置顶、切换未读及确认删除，取消保持会话", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedMenuChats(page, "light");
  const link = page.locator('.recent-main[href="/chats/menu-chat-2"]');
  const row = page.locator(".recent-row").filter({ has: link });
  await link.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "菜单验收的操作" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(menu.getByRole("menuitem", { name: "标为已读" })).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(row.getByLabel("已置顶", { exact: true })).toBeVisible();
  await expect(link).toBeFocused();
  await page.keyboard.press("Shift+F10");
  await expect(menu.getByRole("menuitem").first()).toHaveText("取消置顶");
  await page.screenshot({
    path: ".cache/chat-context-menu-desktop.png",
    animations: "disabled",
  });
  await page.keyboard.press("Enter");
  await expect(row.getByLabel("已置顶", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Shift+F10");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(row.getByLabel("未读消息", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Shift+F10");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(row.getByLabel("未读消息", { exact: true })).toBeVisible();
  await page.keyboard.press("Shift+F10");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  const confirmation = page.getByRole("dialog", {
    name: "删除聊天",
    exact: true,
  });
  await confirmation.getByRole("button", { name: "取消", exact: true }).click();
  await expect(row).toBeVisible();
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(link).toBeFocused();
  await page.keyboard.press("Shift+F10");
  await menu.getByRole("menuitem", { name: "删除", exact: true }).click();
  await confirmation
    .getByRole("button", { name: "删除对话", exact: true })
    .click();
  await expect(row).toHaveCount(0);
  await expect(page).toHaveURL(/\/chats$/);
  await page.reload();
  await expect(page.locator(".chat-list-panel")).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("真实触控松手后可连续置顶、标未读，删除需二次确认且取消不删", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedMenuChats(page, "light");
  const touch = await page.context().newCDPSession(page);
  await touch.send("Emulation.setTouchEmulationEnabled", {
    enabled: true,
    maxTouchPoints: 1,
  });
  const link = page.locator('.recent-main[href="/chats/menu-chat-0"]');
  const row = page.locator(".recent-row").filter({ has: link });
  const menu = page.getByRole("menu", { name: "午后闲聊的操作" });
  const open = async () => {
    await touchStart(touch, link);
    await expect(menu).toBeVisible();
    await touchEnd(touch);
    await page.waitForTimeout(350);
    await expect(menu).toBeVisible();
    await expect(page).toHaveURL(/\/chats$/);
  };
  const tap = async (target: Locator) => {
    await touchStart(touch, target);
    await touchEnd(touch);
  };
  await open();
  await tap(menu.getByRole("menuitem", { name: "置顶", exact: true }));
  await expect(row.getByLabel("已置顶", { exact: true })).toBeVisible();
  await open();
  await tap(menu.getByRole("menuitem", { name: "标为未读", exact: true }));
  await expect(row.getByLabel("未读消息", { exact: true })).toBeVisible();
  await open();
  await page.screenshot({
    path: ".cache/chat-context-menu-native-release.png",
    animations: "disabled",
  });
  await tap(menu.getByRole("menuitem", { name: "删除", exact: true }));
  const confirmation = page.getByRole("dialog", {
    name: "删除聊天",
    exact: true,
  });
  await expect(confirmation).toBeVisible();
  await expect(row).toBeAttached();
  await tap(confirmation.getByRole("button", { name: "取消", exact: true }));
  await expect(confirmation).toHaveCount(0);
  await expect(row).toBeVisible();
  await expect(menu).toBeVisible();
  await tap(menu.getByRole("menuitem", { name: "删除", exact: true }));
  await expect(confirmation).toBeVisible();
  await expect(row).toBeAttached();
  await tap(
    confirmation.getByRole("button", { name: "删除对话", exact: true }),
  );
  await expect(confirmation).toHaveCount(0);
  await expect(row).toHaveCount(0);
  await expect(page).toHaveURL(/\/chats$/);
});
