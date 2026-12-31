import { test, expect } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test("主动来信设置、未命中加10%、系统通知导航及收件去重", async ({ page }) => {
  test.setTimeout(90000);
  await mockWorkspaceAccount(page);
  await page.addInitScript(() => {
    const notifications: {
      title: string;
      options: NotificationOptions;
      closed: boolean;
      onclick: ((event: Event) => void) | null;
    }[] = [];
    class LocalSystemNotification {
      static permission = "granted";
      static async requestPermission() {
        return "granted";
      }
      closed = false;
      onclick: ((event: Event) => void) | null = null;
      constructor(
        readonly title: string,
        readonly options: NotificationOptions = {},
      ) {
        notifications.push(this);
      }
      close() {
        this.closed = true;
      }
    }
    Object.assign(window, { __proactiveSystemNotifications: notifications });
    Object.defineProperty(window, "Notification", {
      configurable: true,
      value: LocalSystemNotification,
    });
  });
  const policies = new Map<string, Record<string, unknown>>();
  const inbox: Record<string, unknown>[] = [];
  let rolls = 0;
  let activityCount = 0;
  let readCount = 0;
  const conversationIsUnread = () =>
    page.evaluate(async () => {
      const path = "/src/data/db/index.ts";
      const { db } = await import(/* @vite-ignore */ path);
      return Boolean((await db.conversations.get("dice-chat"))?.unread);
    });
  await page.route("**/api/v1/me/proactive**", async (route) => {
    const request = route.request();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    const path = new URL(request.url()).pathname.replace(
      "/api/v1/me/proactive",
      "",
    );
    if (request.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    if (path === "")
      return route.fulfill({ headers, json: { data: [...policies.values()] } });
    if (path === "/inbox")
      return route.fulfill({ headers, json: { data: inbox } });
    if (path.endsWith("/read")) {
      readCount++;
      inbox.forEach((message) => {
        message.readAt = Date.now();
      });
      return route.fulfill({ status: 204, headers });
    }
    if (path.endsWith("/activity")) {
      activityCount++;
      return route.fulfill({
        headers,
        json: { data: policies.get("dice-chat") },
      });
    }
    if (path.endsWith("/roll")) {
      rolls++;
      const current = policies.get("dice-chat")!;
      current.lastRoll = rolls < 3 ? 90 : 10;
      current.lastProbabilityPercent = current.currentProbabilityPercent;
      current.consecutiveMisses = rolls < 3 ? rolls : 0;
      current.currentProbabilityPercent = rolls < 3 ? 20 + rolls * 10 : 20;
      current.lastOutcome = rolls < 3 ? "miss" : "generated";
      current.lastCheckedAt = Date.now();
      if (rolls === 3) {
        inbox.push({
          id: "proactive-cloud-id",
          conversationId: "dice-chat",
          personaId: "dice-persona",
          senderName: "骰子伙伴",
          avatar: "骰",
          content: "今天有什么想分享的吗？我想听你说说。",
          createdAt: Date.now(),
          readAt: null,
          notificationsEnabled: true,
        });
        current.sentToday = 1;
      }
      return route.fulfill({ headers, json: { data: current } });
    }
    if (request.method() === "PUT") {
      const { context, ...body } = request.postDataJSON();
      expect(context.length).toBeLessThanOrEqual(12);
      const policy = {
        ...body,
        conversationId: "dice-chat",
        version: body.version + 1,
        currentProbabilityPercent: body.probabilityPercent,
        consecutiveMisses: 0,
        lastProbabilityPercent: 0,
        nextCheckAt: Date.now() + 1800000,
        lastSentAt: 0,
        lastUserMessageAt: 1,
        lastRoll: null,
        lastOutcome: body.enabled ? "not_idle" : "disabled",
        lastCheckedAt: 0,
        errorMessage: "",
        sentToday: 0,
      };
      policies.set("dice-chat", policy);
      return route.fulfill({ headers, json: { data: policy } });
    }
    if (request.method() === "DELETE") {
      policies.delete("dice-chat");
      return route.fulfill({ status: 204, headers });
    }
    return route.fulfill({ status: 404, headers });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/chats", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".profile-entry")).toBeVisible({ timeout: 15000 });
  await page.evaluate(async () => {
    const path = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ path);
    await db.ai_connections.put({
      id: "dice-connection",
      providerType: "openai",
      displayName: "测试连接",
      baseUrl: "https://api.openai.com/v1",
      apiKeyRef: "dice-key",
      defaultModel: "test",
      enabled: true,
      requestTimeoutMs: 1000,
      maxRetries: 0,
      createdAt: 1,
      updatedAt: 1,
    });
    await db.personas.put({
      id: "dice-persona",
      name: "骰子伙伴",
      avatar: "骰",
      description: "",
      systemPrompt: "自然地交流",
      connectionId: "dice-connection",
      model: "test",
      temperature: 0.7,
      maxOutputTokens: 1000,
      memoryEnabled: true,
      createdAt: 1,
      updatedAt: 1,
    });
    await db.conversations.put({
      id: "dice-chat",
      kind: "private",
      personaId: "dice-persona",
      title: "骰子伙伴",
      createdAt: 1,
      lastMessageAt: 1,
    });
    window.dispatchEvent(new Event("stellatalk:changed"));
  });
  const chatLink = page.locator('.recent-main[href="/chats/dice-chat"]');
  const unreadBadge = chatLink.getByLabel("未读消息", { exact: true });
  await expect(chatLink).toBeVisible();
  await chatLink.click();
  await page.getByRole("button", { name: "更多对话操作" }).click();
  await expect(page).toHaveURL(/\/chats\/dice-chat\/info$/);
  await page.getByRole("link", { name: "主动来信" }).click();
  await expect(
    page.getByRole("heading", { name: "主动来信", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".frequency-options")).toHaveCount(0);
  await expect(page.getByLabel("开启主动来信", { exact: true })).toBeHidden();
  // Keep this browser test deterministic regardless of its real local hour.
  await page.locator(".advanced-settings > summary").click();
  await expect(page.getByLabel("开启主动来信", { exact: true })).toBeChecked();
  await expect(page.getByLabel("主动来信消息提醒")).toBeVisible();
  await page.getByLabel("免打扰开始").fill("08:00");
  await page.getByLabel("免打扰结束").fill("08:00");
  await page.getByRole("button", { name: "保存主动来信设置" }).click();
  await expect(page.locator(".policy-card")).toHaveCount(1);
  await page.locator(".policy-record > summary").click();
  const nextProbability = page
    .locator(".policy-record dl > div")
    .filter({ has: page.locator("dt", { hasText: "下次概率" }) })
    .locator("dd");
  await expect(nextProbability).toHaveText("20%");
  for (const percent of [30, 40]) {
    await page.getByRole("button", { name: "立即掷骰", exact: true }).click();
    await expect(nextProbability).toContainText(`${percent}%`);
  }
  await page.getByRole("button", { name: "立即掷骰", exact: true }).click();
  await expect(nextProbability).toHaveText("20%");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __proactiveSystemNotifications: unknown[] })
            .__proactiveSystemNotifications.length,
      ),
    )
    .toBe(1);
  expect(
    await page.evaluate(() => {
      const notification = (
        window as unknown as {
          __proactiveSystemNotifications: {
            title: string;
            options: NotificationOptions;
          }[];
        }
      ).__proactiveSystemNotifications[0]!;
      return { title: notification.title, body: notification.options.body };
    }),
  ).toEqual({
    title: "骰子伙伴",
    body: "今天有什么想分享的吗？我想听你说说。",
  });
  await expect(page.locator(".incoming-message-banner")).toHaveCount(0);
  await page.screenshot({
    path: ".cache/proactive-mobile.png",
    fullPage: true,
  });
  await page
    .getByRole("navigation", { name: "移动端导航", exact: true })
    .getByRole("link", { name: "消息", exact: true })
    .click();
  await expect(chatLink).toBeVisible();
  await expect(unreadBadge).toBeVisible();
  await expect.poll(conversationIsUnread).toBe(true);
  await page.evaluate(() => {
    const notification = (
      window as unknown as {
        __proactiveSystemNotifications: {
          onclick: ((event: Event) => void) | null;
        }[];
      }
    ).__proactiveSystemNotifications[0]!;
    notification.onclick?.(new Event("click"));
  });
  await expect(page).toHaveURL(/\/chats\/dice-chat$/);
  await expect(page.locator(".message-assistant .message-content")).toHaveText([
    "今天有什么想分享的吗？",
    "我想听你说说。",
  ]);
  await expect.poll(() => readCount).toBeGreaterThan(0);
  await expect.poll(conversationIsUnread).toBe(false);
  expect(activityCount).toBeGreaterThan(0);
  const stored = await page.evaluate(async () => {
    const path = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ path);
    return await db.messages
      .where("conversationId")
      .equals("dice-chat")
      .toArray();
  });
  expect(stored).toHaveLength(1);
  expect(stored[0].senderType).toBe("assistant");
  await page.reload();
  await expect(page.locator("article.message")).toHaveCount(1);
  await expect(page.getByLabel("新消息提醒", { exact: true })).toHaveCount(0);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __proactiveSystemNotifications: unknown[] })
          .__proactiveSystemNotifications.length,
    ),
  ).toBe(0);
  await page.getByRole("link", { name: "返回聊天列表", exact: true }).click();
  await expect(chatLink).toBeVisible();
  await expect(unreadBadge).toHaveCount(0);
  await page.reload();
  await expect(chatLink).toBeVisible();
  await expect(unreadBadge).toHaveCount(0);
  await expect.poll(conversationIsUnread).toBe(false);

  // A genuinely new delivery must become unread even if its timestamp matches
  // the previous message; the notification ID distinguishes the two deliveries.
  const laterMessage = "又想到一件想和你分享的事。";
  inbox.push({
    ...inbox[0],
    id: "proactive-cloud-later-id",
    content: laterMessage,
    readAt: null,
  });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(unreadBadge).toBeVisible();
  await expect(chatLink).toContainText(laterMessage);
  await expect.poll(conversationIsUnread).toBe(true);
  await page.reload();
  await expect(chatLink).toBeVisible();
  await expect(unreadBadge).toBeVisible();
  await expect.poll(conversationIsUnread).toBe(true);
  await chatLink.click();
  await expect(page.locator("article.message")).toHaveCount(2);
  await expect(page.locator(".message-assistant")).toContainText([
    "今天有什么想分享的吗？",
    laterMessage,
  ]);
  await expect.poll(conversationIsUnread).toBe(false);
  await page.getByRole("link", { name: "返回聊天列表", exact: true }).click();
  await expect(chatLink).toBeVisible();
  await expect(unreadBadge).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/proactive");
  await expect(page.locator(".policy-card")).toHaveCount(1);
  await page.screenshot({
    path: ".cache/proactive-desktop.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "暂停", exact: true }).click();
  await expect(page.locator(".policy-status")).toHaveText("已暂停");
  await expect(
    page.getByLabel("开启主动来信", { exact: true }),
  ).not.toBeChecked();
  await page.locator(".policy-record > summary").click();
  await page.getByRole("button", { name: /删除.*主动来信规则/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "删除", exact: true })
    .click();
  await expect(page.locator(".policy-card")).toHaveCount(0);
});
