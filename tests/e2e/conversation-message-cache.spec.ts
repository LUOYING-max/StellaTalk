import { mkdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import type { DBCoreQueryRequest } from "dexie";
import { mockWorkspaceAccount } from "./workspace-account";

async function setup(page: Page) {
  await mockWorkspaceAccount(page);
  await page.goto("/chats");
  await expect(page.locator(".profile-entry h1").first()).toBeVisible({
    timeout: 30_000,
  });
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts",
      storePath = "/src/stores/workspace.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    const now = Date.now() - 100_000;
    await db.personas.put({
      id: "cache-persona",
      name: "缓存伙伴",
      avatar: "星",
      description: "",
      systemPrompt: "陪伴",
      connectionId: "",
      model: "",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.conversations.put({
      id: "cache-chat",
      kind: "private",
      title: "缓存伙伴",
      personaId: "cache-persona",
      createdAt: now,
      lastMessageAt: now + 90,
    });
    await db.messages.bulkAdd(
      Array.from({ length: 90 }, (_, i) => ({
        id: `cache-message-${i + 1}`,
        conversationId: "cache-chat",
        senderType: "assistant",
        senderPersonaId: "cache-persona",
        content: `已缓存的历史 ${i + 1}`,
        status: "sent",
        createdAt: now + i + 1,
      })),
    );
    await useWorkspaceStore().refresh();
    const metrics = { historyQueries: 0, emptyFlashes: 0 };
    Reflect.set(window, "messageCacheMetrics", metrics);
    const core = db.messages.core;
    const query = core.query.bind(core);
    core.query = (request: DBCoreQueryRequest) => {
      if (
        request.query.index.name === "[conversationId+createdAt+id]" &&
        (request.limit ?? Infinity) >= 50
      )
        metrics.historyQueries++;
      return query(request);
    };
    new MutationObserver(() => {
      if (document.querySelector(".conversation-empty")) metrics.emptyFlashes++;
    }).observe(document.getElementById("app")!, {
      subtree: true,
      childList: true,
    });
  });
}

async function openChat(page: Page) {
  await page.locator('.recent-main[href="/chats/cache-chat"]').click();
  await expect(page.locator(".conversation-title h1")).toHaveText("缓存伙伴");
  await expect(page.locator("#message-cache-message-90")).toBeVisible();
}
async function leaveChat(page: Page) {
  await page.getByRole("link", { name: "返回聊天列表", exact: true }).click();
  await expect(page.locator(".mobile-chat-header")).toBeVisible();
}
async function metrics(page: Page) {
  return page.evaluate(
    () =>
      Reflect.get(window, "messageCacheMetrics") as {
        historyQueries: number;
        emptyFlashes: number;
      },
  );
}

test("从消息页进入会话播放过渡并尊重减少动态效果", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await setup(page);
  await page.evaluate(() => {
    const animations: string[] = [];
    Reflect.set(window, "conversationEntryAnimations", animations);
    document.addEventListener("animationstart", (event) => {
      if (
        event.target instanceof Element &&
        event.target.matches(".conversation-detail")
      )
        animations.push(event.animationName);
    });
  });

  const animations = () =>
    page.evaluate(() => Reflect.get(window, "conversationEntryAnimations"));
  await openChat(page);
  await expect.poll(animations).toEqual(["conversation-enter"]);

  await leaveChat(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openChat(page);
  await expect(page.locator(".conversation-detail")).toHaveCSS(
    "animation-name",
    "none",
  );
  expect(await animations()).toEqual(["conversation-enter"]);
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 320, height: 568 },
]) {
  test.describe(`聊天记录懒加载 ${viewport.width}px`, () => {
    test.use({ viewport });
    test("重进立即复用历史，只增量合并来信；已展开页、删除和刷新均正确", async ({
      page,
    }) => {
      test.setTimeout(90_000);
      await setup(page);
      await openChat(page);
      await expect(page.locator("article.message")).toHaveCount(50);
      expect((await metrics(page)).historyQueries).toBe(1);
      for (let i = 0; i < 3; i++) {
        await leaveChat(page);
        await openChat(page);
        await expect(page.locator("article.message")).toHaveCount(50);
      }
      expect(await metrics(page)).toEqual({
        historyQueries: 1,
        emptyFlashes: 0,
      });
      await page
        .getByRole("button", { name: "加载更早的消息", exact: true })
        .click();
      await expect(page.locator("article.message")).toHaveCount(90);
      expect((await metrics(page)).historyQueries).toBe(2);
      await leaveChat(page);
      await openChat(page);
      await expect(page.locator("article.message")).toHaveCount(90);
      expect((await metrics(page)).historyQueries).toBe(2);
      await leaveChat(page);
      await page.evaluate(async () => {
        const dbPath = "/src/data/db/index.ts",
          storePath = "/src/stores/workspace.ts";
        const { db } = await import(/* @vite-ignore */ dbPath);
        const { useWorkspaceStore } = await import(
          /* @vite-ignore */ storePath
        );
        const conversation = await db.conversations.get("cache-chat");
        const now = conversation.lastMessageAt + 1;
        await db.messages.add({
          id: "cache-new-incoming",
          conversationId: "cache-chat",
          senderType: "assistant",
          senderPersonaId: "cache-persona",
          content: "这是一条新增来信",
          status: "sent",
          createdAt: now,
        });
        await db.conversations.update("cache-chat", {
          lastMessageAt: now,
          unread: true,
          unreadRevision: 1,
        });
        await useWorkspaceStore().refresh();
      });
      await openChat(page);
      await expect(page.locator("#message-cache-new-incoming")).toContainText(
        "这是一条新增来信",
      );
      await expect(page.locator("article.message")).toHaveCount(91);
      expect(await metrics(page)).toEqual({
        historyQueries: 2,
        emptyFlashes: 0,
      });
      await leaveChat(page);
      await page.evaluate(async () => {
        const dbPath = "/src/data/db/index.ts",
          storePath = "/src/stores/workspace.ts";
        const { db } = await import(/* @vite-ignore */ dbPath);
        const { useWorkspaceStore } = await import(
          /* @vite-ignore */ storePath
        );
        await db.messages.delete("cache-message-50");
        await db.messages.update("cache-message-51", {
          content: "已更新的历史内容",
        });
        await useWorkspaceStore().refresh();
      });
      await openChat(page);
      await expect(page.locator("#message-cache-message-50")).toHaveCount(0);
      await expect(page.locator("#message-cache-message-51")).toContainText(
        "已更新的历史内容",
      );
      expect((await metrics(page)).historyQueries).toBe(2);
      await mkdir(".cache/conversation-message-cache", { recursive: true });
      await page.screenshot({
        path: `.cache/conversation-message-cache/chat-${viewport.width}.png`,
      });
      await page.reload();
      await expect(page.locator("#message-cache-new-incoming")).toContainText(
        "这是一条新增来信",
      );
      await expect(page.locator("#message-cache-message-50")).toHaveCount(0);
      await expect(page.locator(".conversation-empty")).toHaveCount(0);
    });
  });
}
