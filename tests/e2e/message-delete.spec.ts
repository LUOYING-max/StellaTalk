import { expect, test, type Locator } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test("长按消息用图标卡片复制引用删除，保留其余历史并持久化", async ({
  page,
}) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(45000);
  await mockWorkspaceAccount(page);
  await page.addInitScript(() => {
    const state = window as typeof window & { __messageCopies: string[] };
    state.__messageCopies = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        async writeText(value: string) {
          state.__messageCopies.push(value);
        },
      },
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/chats", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".profile-entry h1")).toBeVisible({
    timeout: 45000,
  });
  await page.evaluate(async () => {
    const path = "/src/data/repositories/index.ts";
    const { repository } = await import(/* @vite-ignore */ path);
    const now = Date.now();
    await repository.savePersona({
      id: "delete-persona",
      name: "删除测试伙伴",
      avatar: "星",
      description: "",
      systemPrompt: "",
      connectionId: "",
      model: "",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: true,
      createdAt: now,
      updatedAt: now,
    });
    await repository.createConversation({
      id: "delete-chat",
      kind: "private",
      title: "删除测试伙伴",
      personaId: "delete-persona",
      createdAt: now,
      lastMessageAt: now,
    });
    await repository.saveMessages(
      Array.from({ length: 60 }, (_, index) => ({
        id: `delete-${index}`,
        conversationId: "delete-chat",
        senderType: index % 2 ? "assistant" : "user",
        ...(index % 2 ? { senderPersonaId: "delete-persona" } : {}),
        content: `第 ${index + 1} 条消息`,
        status: "sent",
        createdAt: now + index,
      })),
    );
    window.dispatchEvent(new Event("stellatalk:changed"));
  });
  await page.locator('a[href="/chats/delete-chat"]').last().click();
  await expect(page).toHaveURL(/\/chats\/delete-chat$/, { timeout: 45000 });
  await expect(page.locator("article.message")).toHaveCount(50);
  await page.getByRole("button", { name: "加载更早的消息" }).click();
  await expect(page.locator("article.message")).toHaveCount(60);
  const older = page.locator("#message-delete-1 .message-body");
  const menu = page.getByRole("menu", { name: "消息操作", exact: true });
  const touch = await page.context().newCDPSession(page);
  await touch.send("Emulation.setTouchEmulationEnabled", {
    enabled: true,
    maxTouchPoints: 1,
  });
  const touchStart = async (target: Locator) => {
    const bounds = await target.boundingBox();
    expect(bounds).not.toBeNull();
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [
        { x: bounds!.x + bounds!.width / 2, y: bounds!.y + bounds!.height / 2 },
      ],
    });
  };
  const touchEnd = () =>
    touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  const tap = async (target: Locator) => {
    await touchStart(target);
    await touchEnd();
  };
  const hold = async () => {
    await older.scrollIntoViewIfNeeded();
    await touchStart(older);
    await expect(menu).toBeVisible();
    await page
      .locator(".message-context-backdrop")
      .dispatchEvent("contextmenu");
    await page.waitForTimeout(600);
    await touchEnd();
    await page.waitForTimeout(350);
    await expect(menu).toBeVisible();
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
      "",
    );
  };
  await hold();
  await expect(menu.getByRole("menuitem")).toHaveText([
    "复制",
    "引用",
    "删除",
    "重新生成",
  ]);
  await expect(menu).toHaveCSS("background-color", "rgb(75, 77, 80)");
  const menuBounds = await menu.boundingBox();
  expect(menuBounds).not.toBeNull();
  expect(menuBounds!.width).toBeLessThanOrEqual(190);
  expect(menuBounds!.height).toBeLessThanOrEqual(46);
  for (const item of await menu.getByRole("menuitem").all()) {
    await expect(item.locator("svg")).toBeVisible();
    await expect(item).toHaveCSS("user-select", "none");
    const layout = await item.evaluate((element) => {
      const icon = element.querySelector("svg")!.getBoundingClientRect();
      const label = element.querySelector("span")!.getBoundingClientRect();
      const button = element.getBoundingClientRect();
      return {
        iconBottom: icon.bottom,
        labelTop: label.top,
        width: button.width,
        height: button.height,
      };
    });
    expect(layout.iconBottom).toBeLessThan(layout.labelTop);
    expect(layout.width).toBeGreaterThanOrEqual(40);
    expect(layout.height).toBeGreaterThanOrEqual(40);
  }
  await expect(page.locator(".message-tools button")).toHaveCount(0);
  await page.screenshot({ path: ".cache/message-context-actions-light.png" });
  await tap(menu.getByRole("menuitem", { name: "复制", exact: true }));
  await expect(menu).toHaveCount(0);
  expect(
    await page.evaluate(
      () =>
        (window as typeof window & { __messageCopies: string[] })
          .__messageCopies,
    ),
  ).toEqual(["第 2 条消息"]);
  await hold();
  await tap(menu.getByRole("menuitem", { name: "引用", exact: true }));
  await expect(page.getByLabel("正在引用", { exact: true })).toContainText(
    "第 2 条消息",
  );
  await page.getByRole("button", { name: "取消引用", exact: true }).click();
  await hold();
  const remove = page.getByRole("menuitem", { name: "删除", exact: true });
  await expect(remove).toBeVisible();
  const bounds = await remove.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  await tap(remove);
  await touch.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await expect(page.locator("#message-delete-1")).toHaveCount(0);
  await expect(page.locator("article.message")).toHaveCount(59);
  // A subsequent metadata refresh must retain the expanded history.
  await page.evaluate(() =>
    window.dispatchEvent(new Event("stellatalk:changed")),
  );
  await expect.poll(() => page.locator("article.message").count()).toBe(59);
  await expect(page.locator("#message-delete-0")).toBeAttached();
  await page.reload();
  await expect(page.locator("article.message")).toHaveCount(50);
  await page.getByRole("button", { name: "加载更早的消息" }).click();
  await expect(page.locator("article.message")).toHaveCount(59);
  await expect(page.locator("#message-delete-1")).toHaveCount(0);

  // Deleting the user's bubble leaves the AI response intact.
  const own = page.locator("#message-delete-58 .message-body");
  await own.scrollIntoViewIfNeeded();
  // Let the programmatic scroll event finish before opening a scroll-dismissed menu.
  await own.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  await own.click({ button: "right" });
  await page.getByRole("menuitem", { name: "删除", exact: true }).click();
  await expect(page.locator("#message-delete-58")).toHaveCount(0);
  await expect(page.locator("#message-delete-59")).toBeAttached();
  await page.evaluate(async () => {
    const path = "/src/data/repositories/index.ts";
    const { repository } = await import(/* @vite-ignore */ path);
    await repository.setSettings({ theme: "dark" });
    window.dispatchEvent(new Event("stellatalk:changed"));
  });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page
    .locator("#message-delete-59 .message-body")
    .click({ button: "right" });
  await expect(remove).toBeVisible();
  await page.screenshot({ path: ".cache/message-delete-dark.png" });
  await page.keyboard.press("Escape");
  await expect(remove).toHaveCount(0);
});
