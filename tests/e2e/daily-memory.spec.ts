import { test, expect } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test.use({ timezoneId: "Asia/Shanghai" });

test("零点自动记忆按日期追加且不改聊天与未读，手机可查看并关闭", async ({
  page,
}) => {
  test.setTimeout(120000);
  const originalMemory = "手动记忆：用户喜欢桂花香。";
  const summary =
    "- 用户与伙伴约定周末去海边散步，目前仍是计划。\n- 用户计划在 2026-11-13 买一束花。";
  const requests: Record<string, unknown>[] = [];
  await mockWorkspaceAccount(page);
  await page.route("https://daily-memory.example.test/**", async (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    requests.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      headers,
      contentType: "text/event-stream",
      body: `data: ${JSON.stringify({ choices: [{ delta: { content: summary }, finish_reason: null }] })}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`,
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install({ time: new Date("2026-11-12T23:58:00+08:00") });
  await page.goto("/settings/personas", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("button", { name: "创建伙伴", exact: true }),
  ).toBeVisible({ timeout: 60000 });
  const initial = await page.evaluate(async (memory) => {
    const databasePath = "/src/data/db/index.ts";
    const repositoryPath = "/src/data/repositories/index.ts";
    const credentialsPath = "/src/core/security/credentials.ts";
    const dailyPath = "/src/core/memory/daily.ts";
    const storePath = "/src/stores/workspace.ts";
    const { db } = await import(/* @vite-ignore */ databasePath);
    const { repository } = await import(/* @vite-ignore */ repositoryPath);
    const { credentials } = await import(/* @vite-ignore */ credentialsPath);
    const { getDailyMemorySettings, scanDailyMemories } = await import(
      /* @vite-ignore */ dailyPath
    );
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    const now = Date.now();
    const messageAt = new Date("2026-11-12T22:05:00+08:00").getTime();
    await repository.saveConnection({
      id: "daily-connection",
      providerType: "openai",
      displayName: "每日记忆测试服务",
      baseUrl: "https://daily-memory.example.test/v1",
      apiKeyRef: "daily-memory-key",
      defaultModel: "daily-test-model",
      enabled: true,
      requestTimeoutMs: 10000,
      maxRetries: 0,
      createdAt: now,
      updatedAt: now,
    });
    await credentials.set(
      "daily-memory-key",
      "synthetic-daily-memory-test-key",
    );
    await repository.savePersona({
      id: "daily-persona",
      name: "记忆验收伙伴",
      avatar: "忆",
      description: "",
      systemPrompt: "自然地陪伴用户，不需要在摘要中复述这段性格。",
      memory,
      connectionId: "daily-connection",
      model: "daily-test-model",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: true,
      createdAt: now,
      updatedAt: now,
    });
    await db.conversations.put({
      id: "daily-chat",
      kind: "private",
      title: "记忆验收伙伴",
      personaId: "daily-persona",
      unread: true,
      unreadRevision: 77,
      createdAt: messageAt,
      lastMessageAt: messageAt + 60000,
    });
    await db.messages.bulkPut([
      {
        id: "daily-user",
        conversationId: "daily-chat",
        senderType: "user",
        content: "周末想和你一起去海边散步，明天想买一束花。",
        status: "sent",
        createdAt: messageAt,
      },
      {
        id: "daily-assistant",
        conversationId: "daily-chat",
        senderType: "assistant",
        senderPersonaId: "daily-persona",
        content: "好呀，我们把海边散步记作周末的计划。",
        status: "sent",
        createdAt: messageAt + 60000,
        completedAt: messageAt + 61000,
      },
    ]);
    const settings = await getDailyMemorySettings("daily-persona");
    await scanDailyMemories({ force: true });
    await useWorkspaceStore().refresh();
    return {
      settings,
      memory: (await db.personas.get("daily-persona"))?.memory,
      conversation: await db.conversations.get("daily-chat"),
      messages: await db.messages
        .where("conversationId")
        .equals("daily-chat")
        .toArray(),
    };
  }, originalMemory);
  expect(initial.settings.enabled).toBe(true);
  expect(initial.memory).toBe(originalMemory);
  expect(requests).toHaveLength(0);

  await page.clock.setSystemTime(new Date("2026-11-13T00:00:00+08:00"));
  const archived = await page.evaluate(async () => {
    const databasePath = "/src/data/db/index.ts";
    const dailyPath = "/src/core/memory/daily.ts";
    const storePath = "/src/stores/workspace.ts";
    const { db } = await import(/* @vite-ignore */ databasePath);
    const { getDailyMemorySettings, scanDailyMemories } = await import(
      /* @vite-ignore */ dailyPath
    );
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    await scanDailyMemories({ force: true });
    await scanDailyMemories({ force: true });
    await useWorkspaceStore().refresh();
    return {
      memory: (await db.personas.get("daily-persona"))?.memory as string,
      settings: await getDailyMemorySettings("daily-persona"),
      conversation: await db.conversations.get("daily-chat"),
      messages: await db.messages
        .where("conversationId")
        .equals("daily-chat")
        .toArray(),
    };
  });
  expect(archived.memory).toContain(originalMemory);
  expect(archived.memory).toContain(summary);
  expect(
    archived.memory.split("<!-- stellatalk:daily-memory:2026-11-12 -->"),
  ).toHaveLength(2);
  expect(archived.settings.lastWrittenDate).toBe("2026-11-12");
  expect(archived.settings.error).toBeFalsy();
  expect(archived.conversation).toEqual(initial.conversation);
  expect(archived.messages).toEqual(initial.messages);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    model: "daily-test-model",
    temperature: 0.2,
  });
  expect(requests[0]).not.toHaveProperty("tools");
  expect(requests[0]).not.toHaveProperty("tool_choice");
  expect(JSON.stringify(requests[0])).toContain("2026-11-12");
  expect(JSON.stringify(requests[0])).toContain("周末想和你一起去海边散步");
  expect(JSON.stringify(requests[0])).not.toContain(originalMemory);

  await page
    .getByRole("button", { name: "编辑记忆验收伙伴", exact: true })
    .click();
  const automatic = page.getByRole("switch", {
    name: "每日自动记忆",
    exact: true,
  });
  await expect(automatic).toBeChecked();
  await expect(page.locator(".daily-memory-settings")).toContainText(
    "最近写入：2026-11-12",
  );
  await page.getByRole("tab", { name: "记忆", exact: true }).click();
  await page.getByRole("button", { name: "编辑长期记忆", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "长期记忆", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".daily-memory-settings")).toHaveCount(0);
  const editor = page.locator("#persona-long-memory");
  await expect(editor).toHaveValue(
    archived.memory
      .replace(/^<!-- stellatalk:daily-memory:\d{4}-\d{2}-\d{2} -->\n/gm, "")
      .replace(/\n<!-- \/stellatalk:daily-memory -->/g, ""),
  );
  expect(await editor.inputValue()).not.toContain("<!--");
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth + 1 &&
        document.body.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "artifacts/daily-memory/390.png",
    fullPage: true,
  });

  await page.getByRole("button", { name: "完成", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "编辑 AI 伙伴", exact: true }),
  ).toBeVisible();
  await expect(automatic).toBeChecked();
  await automatic.uncheck();
  await expect(automatic).not.toBeChecked();
  await expect(automatic).toBeEnabled();
  await page.evaluate(async () => {
    const databasePath = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ databasePath);
    await db.messages.bulkPut([
      {
        id: "daily-user-next",
        conversationId: "daily-chat",
        senderType: "user",
        content: "今天买到了花，晚上想看一部电影。",
        status: "sent",
        createdAt: new Date("2026-11-13T20:00:00+08:00").getTime(),
      },
      {
        id: "daily-assistant-next",
        conversationId: "daily-chat",
        senderType: "assistant",
        senderPersonaId: "daily-persona",
        content: "收到，电影还只是今晚的计划。",
        status: "sent",
        createdAt: new Date("2026-11-13T20:01:00+08:00").getTime(),
      },
    ]);
  });
  await page.clock.setSystemTime(new Date("2026-11-14T00:00:00+08:00"));
  const disabled = await page.evaluate(async () => {
    const databasePath = "/src/data/db/index.ts";
    const dailyPath = "/src/core/memory/daily.ts";
    const { db } = await import(/* @vite-ignore */ databasePath);
    const { getDailyMemorySettings, scanDailyMemories } = await import(
      /* @vite-ignore */ dailyPath
    );
    await scanDailyMemories({ force: true });
    return {
      settings: await getDailyMemorySettings("daily-persona"),
      memory: (await db.personas.get("daily-persona"))?.memory,
      unread: (await db.conversations.get("daily-chat"))?.unread,
      messages: await db.messages
        .where("conversationId")
        .equals("daily-chat")
        .count(),
    };
  });
  expect(disabled.settings.enabled).toBe(false);
  expect(disabled.memory).toBe(archived.memory);
  expect(disabled.unread).toBe(true);
  expect(disabled.messages).toBe(4);
  expect(requests).toHaveLength(1);
});
