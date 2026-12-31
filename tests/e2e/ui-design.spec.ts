import { mkdir } from "node:fs/promises";
import { expect as baseExpect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

const expect = baseExpect.configure({ timeout: 30_000 });

async function navigate(page: Page, path: string) {
  await page.evaluate((target) => {
    history.pushState({}, "", target);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
  await expect(page).toHaveURL(new RegExp(`${path}$`));
}

test("聊天阅读、输入与导航在窄屏、横屏和桌面下保持可用", async ({ page }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(30_000);
  page.setDefaultNavigationTimeout(60_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await mkdir("artifacts/ui-design", { recursive: true });
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/chats");
  await expect(
    page.getByRole("navigation", { name: "移动端导航" }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    page.getByRole("button", { name: "我的资料", exact: true }),
  ).toBeVisible();
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts";
    const storePath = "/src/stores/workspace.ts";
    const keyPath = "/src/core/security/credentials.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    const { credentials } = await import(/* @vite-ignore */ keyPath);
    const now = Date.now();
    await credentials.set("design-key", "synthetic-preview-key");
    await db.ai_connections.put({
      id: "design-model",
      providerType: "openai",
      displayName: "我的模型",
      baseUrl: "https://model.example.test/v1",
      apiKeyRef: "design-key",
      defaultModel: "DeepSeek V4",
      enabled: true,
      requestTimeoutMs: 30000,
      maxRetries: 0,
      createdAt: now,
      updatedAt: now,
    });
    await db.personas.put({
      id: "design-persona",
      name: "晴川",
      avatar: "晴",
      description: "一起把生活里的小事安排好",
      systemPrompt: "自然地聊天",
      memory: "",
      connectionId: "design-model",
      model: "DeepSeek V4",
      temperature: 0.7,
      maxOutputTokens: 2048,
      memoryEnabled: true,
      createdAt: now,
      updatedAt: now,
    });
    await db.conversations.bulkPut([
      {
        id: "design-chat",
        title: "周末，去看看山和海",
        kind: "private",
        personaId: "design-persona",
        createdAt: now,
        lastMessageAt: now,
      },
      {
        id: "design-previous",
        title: "一些小小的灵感",
        kind: "private",
        personaId: "design-persona",
        createdAt: now - 86400000,
        lastMessageAt: now - 86400000,
      },
    ]);
    await db.messages.bulkPut([
      {
        id: "design-user",
        conversationId: "design-chat",
        senderType: "user",
        content: "想找个安静的地方过周末，帮我整理一下思路吧。",
        status: "sent",
        createdAt: now - 10000,
      },
      {
        id: "design-assistant",
        conversationId: "design-chat",
        senderType: "assistant",
        senderPersonaId: "design-persona",
        content:
          "当然。先把周末留给自己，安排得松一点就很好。\n\n### 去海边，或是山里\n\n- **想放空**：沿着海边慢慢走，等一场日落。\n- **想换换空气**：选一条轻松的山间步道，带一点喜欢的零食。\n\n不用把行程排满，留一下午给偶然遇见的风景。你更想听海浪，还是山里的鸟鸣？",
        status: "sent",
        createdAt: now - 9000,
        completedAt: now - 7000,
        toolExecutions: [
          {
            id: "design-tool",
            name: "read_memory",
            label: "读取伙伴记忆",
            status: "success",
            startedAt: now - 9000,
            completedAt: now - 8000,
            summary: "喜欢安静的海边和轻松的散步",
          },
        ],
      },
    ]);
    await useWorkspaceStore().refresh();
  });
  await expect(
    page.getByText("周末，去看看山和海", { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: "artifacts/ui-design/chats-light-390.png" });
  await navigate(page, "/chats/design-chat");
  await expect(page.getByRole("textbox", { name: "聊天消息" })).toBeVisible();
  await expect(page.locator(".conversation-title h1")).toHaveText("晴川");
  await expect(page.locator(".conversation-title p")).toHaveCount(0);
  for (const scenario of [
    { width: 390, height: 844, theme: "light", size: "compact" },
    { width: 360, height: 780, theme: "dark", size: "comfortable" },
    { width: 915, height: 412, theme: "light", size: "compact" },
    { width: 1280, height: 900, theme: "light", size: "standard" },
    { width: 1280, height: 900, theme: "dark", size: "standard" },
  ]) {
    await page.setViewportSize({
      width: scenario.width,
      height: scenario.height,
    });
    await page.evaluate(async ({ theme, size }) => {
      const storePath = "/src/stores/workspace.ts";
      const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
      await useWorkspaceStore().setSettings({ theme, layoutSize: size });
    }, scenario);
    await expect(page.locator("html")).toHaveAttribute(
      "data-theme",
      scenario.theme,
    );
    const input = page.getByRole("textbox", { name: "聊天消息" });
    await input.fill("周末去海边走走");
    const geometry = await page.evaluate(() => {
      const rect = (selector: string) => {
        const box = document.querySelector(selector)!.getBoundingClientRect();
        return {
          x: box.x,
          y: box.y,
          right: box.right,
          bottom: box.bottom,
          width: box.width,
          height: box.height,
        };
      };
      return {
        width: innerWidth,
        height: innerHeight,
        documentWidth: document.documentElement.scrollWidth,
        input: rect(".composer textarea"),
        composer: rect(".composer"),
        send: rect(".send-button"),
        thread: rect(".message-thread"),
        header: rect(".conversation-header"),
        settings:
          innerWidth > 760
            ? rect('.sidebar-bottom a[aria-label="设置"]')
            : undefined,
      };
    });
    expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.width + 1);
    expect(geometry.send.right).toBeLessThanOrEqual(geometry.width - 6);
    expect(geometry.send.bottom).toBeLessThanOrEqual(geometry.height - 5);
    expect(geometry.input.width).toBeGreaterThan(190);
    expect(geometry.composer.height).toBeLessThan(160);
    expect(geometry.header.bottom).toBeLessThan(150);
    expect(geometry.thread.width).toBeLessThanOrEqual(760.5);
    if (geometry.settings) {
      expect(geometry.settings.bottom).toBeLessThanOrEqual(geometry.height);
      expect(geometry.settings.height).toBeGreaterThanOrEqual(44);
    }
    await page.screenshot({
      path: `artifacts/ui-design/chat-${scenario.theme}-${scenario.width}.png`,
    });
  }
  await navigate(page, "/chats");
  await expect(page.locator(".chat-idle-pane")).toBeVisible();
  await expect(page.locator(".chat-idle-pane")).toBeEmpty();
  await page.screenshot({
    path: "artifacts/ui-design/chat-home-dark-1280.png",
  });
  expect(errors).toEqual([]);
});
