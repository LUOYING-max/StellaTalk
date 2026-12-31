import { test, expect, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test.setTimeout(120_000);

async function openConversation(page: Page) {
  await mockWorkspaceAccount(page);
  await page.goto("/chats", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".profile-entry h1")).toBeVisible({
    timeout: 60_000,
  });
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const credentialsPath = "/src/core/security/credentials.ts";
    const { credentials } = await import(/* @vite-ignore */ credentialsPath);
    const now = Date.now();
    await db.ai_connections.put({
      id: "info-connection",
      displayName: "信息验收",
      providerType: "openai",
      baseUrl: "https://info.example/v1",
      apiKeyRef: "info-key",
      defaultModel: "test",
      enabled: true,
      requestTimeoutMs: 10000,
      maxRetries: 0,
      createdAt: now,
      updatedAt: now,
    });
    await credentials.set("info-key", "sk-local-info-fixture");
    await db.personas.put({
      id: "info-persona",
      name: "信息伙伴",
      avatar: "信",
      description: "",
      systemPrompt: "简洁回答",
      connectionId: "info-connection",
      model: "test",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: false,
      agent: {
        enabled: false,
        explicitlyDisabled: true,
        tools: [],
        maxToolCalls: 3,
      },
      createdAt: now,
      updatedAt: now,
    });
    await db.conversations.put({
      id: "info-chat",
      kind: "private",
      title: "信息伙伴",
      personaId: "info-persona",
      createdAt: now,
      lastMessageAt: now,
    });
    await db.messages.put({
      id: "info-message",
      conversationId: "info-chat",
      senderType: "assistant",
      senderPersonaId: "info-persona",
      content: "这是一条可以查找和导出的真实消息。",
      status: "sent",
      createdAt: now,
    });
    window.dispatchEvent(new Event("stellatalk:changed"));
  });
  await page.locator('.recent-main[href="/chats/info-chat"]').click();
  // The cold Vite route import must finish before conversation UI assertions.
  await expect(page).toHaveURL(/\/chats\/info-chat$/, { timeout: 15_000 });
  await expect(page.locator(".conversation-title h1")).toHaveText("信息伙伴");
}

async function info(page: Page) {
  await page.getByRole("button", { name: "更多对话操作", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\/info-chat\/info$/);
  await expect(
    page.getByRole("heading", { name: "聊天信息", exact: true }),
  ).toBeVisible();
}

test("独立聊天信息页面保留真实入口、草稿、记录与导出，删除需确认", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const requests: unknown[] = [];
  await page.route("https://info.example/**", async (route) => {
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
      headers,
      contentType: "text/event-stream",
      body: 'data: {"choices":[{"delta":{"content":"已完成真实总结。"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    });
  });
  await openConversation(page);
  await page.getByLabel("聊天消息", { exact: true }).fill("未发送的草稿");
  await info(page);
  await expect(page.locator(".info-row")).toHaveCount(11);
  const settings = page.getByRole("region", { name: "聊天设置", exact: true });
  await expect(settings.locator(".info-row").first()).toHaveText("图片库");
  await expect(settings.locator(".info-row").nth(1)).toHaveText("表情包");
  await expect(
    settings.getByRole("link", { name: "伙伴主页与动态", exact: true }),
  ).toHaveAttribute("href", "/personas/info-persona");
  const rowLabels = await page.locator(".info-row").allTextContents();
  const profileIndex = rowLabels.findIndex((label) =>
    label.includes("伙伴主页与动态"),
  );
  const historyIndex = rowLabels.findIndex((label) =>
    label.includes("查看聊天记录"),
  );
  expect(profileIndex).toBeGreaterThanOrEqual(0);
  expect(historyIndex).toBeGreaterThan(profileIndex);
  await expect(
    page.getByRole("button", { name: "查看聊天记录", exact: true }),
  ).toHaveCount(1);
  for (const label of ["图片库", "表情包"]) {
    const row = settings.getByRole("button", {
      name: `管理信息伙伴的${label}`,
      exact: true,
    });
    await expect(row).toHaveClass(/is-row/);
    await expect(row.locator(":scope > svg")).toHaveCount(2);
    await expect(row.locator("small")).toHaveCount(0);
    await row.click();
    const library = page.getByRole("dialog", {
      name: `信息伙伴的${label}`,
      exact: true,
    });
    await expect(library).toBeVisible();
    await expect(
      library.locator(".persona-media-hint").filter({ hasText: "本机" }),
    ).toContainText("本机 0/200");
    await library.getByRole("button", { name: "取消", exact: true }).click();
    await expect(page).toHaveURL(new RegExp("/chats/info-chat/info$"));
  }
  await expect(page.locator(".info-identity p")).toHaveCount(0);
  await expect(page.locator(".conversation-workspace")).toHaveCount(0);
  await expect(page.locator(".page-swipe-current > .topbar")).toHaveCount(0);
  await expect(
    page.getByRole("navigation", { name: "移动端导航" }),
  ).toBeHidden();
  await expect(
    page.getByRole("link", { name: "摇骰子 · 主动来信", exact: true }),
  ).toHaveAttribute("href", "/proactive?conversation=info-chat");
  await expect(
    page.getByRole("link", { name: "编辑 AI", exact: true }),
  ).toHaveAttribute(
    "href",
    "/settings/personas?edit=info-persona&conversation=info-chat",
  );
  await page.screenshot({
    path: ".cache/conversation-info-mobile.png",
    fullPage: true,
  });
  await page.getByRole("link", { name: "返回对话", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\/info-chat$/);
  await expect(page.getByLabel("聊天消息", { exact: true })).toHaveValue(
    "未发送的草稿",
  );
  await info(page);
  await page.getByRole("button", { name: "查看聊天记录", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\/info-chat$/);
  const history = page.getByRole("dialog", { name: "聊天记录", exact: true });
  await expect(history).toBeVisible();
  await expect(page.getByLabel("聊天消息", { exact: true })).toHaveValue(
    "未发送的草稿",
  );
  await history
    .getByRole("button", { name: "关闭聊天记录", exact: true })
    .click();
  await info(page);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出当前消息", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("信息伙伴.md");
  await expect(page).toHaveURL(/\/chats\/info-chat$/);
  await info(page);
  await page.getByRole("button", { name: "生成对话总结", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\/info-chat$/);
  await expect(page.locator(".message-assistant.message-sent")).toHaveCount(2);
  expect(requests).toHaveLength(1);
  await info(page);
  await page.getByRole("button", { name: "更换聊天背景", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "聊天背景", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "取消背景裁剪", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\/info-chat$/);
  await info(page);
  await page.getByRole("link", { name: "编辑 AI", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "编辑 AI 伙伴", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("伙伴的名字", { exact: true })).toHaveValue(
    "信息伙伴",
  );
  await page.getByRole("button", { name: "关闭弹窗", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\/info-chat\/info$/);
  await expect(
    page.getByRole("heading", { name: "聊天信息", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "删除对话", exact: true }).click();
  const confirmation = page.getByRole("dialog", {
    name: "删除对话？",
    exact: true,
  });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "取消", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\/info-chat\/info$/);
  await page.getByRole("button", { name: "删除对话", exact: true }).click();
  await confirmation.getByRole("button", { name: "删除", exact: true }).click();
  await expect(page).toHaveURL(/\/chats$/);
  await expect(
    page.locator('.recent-main[href="/chats/info-chat"]'),
  ).toHaveCount(0);
});

for (const mediaKind of ["image", "sticker"] as const) {
  const mediaName = mediaKind === "image" ? "图片" : "表情";
  const libraryName = mediaKind === "image" ? "图片库" : "表情包";
  test(`${mediaName}角色默认跟随会话宠物，手动角色和关闭选择刷新后保持，恢复跟随后使用当前宠物`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const roles = [
      { id: "character-neon-chime", name: "霓音" },
      { id: "character-snowbell", name: "雪铃" },
      { id: "character-dusk-star", name: "暮星" },
    ];
    const image = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    // Serve synthetic pixels; this regression verifies selection and persistence.
    await page.route("**/media-packs/**", (route) =>
      route.fulfill({ contentType: "image/png", body: image }),
    );
    await page.route("**/media-packs/manifest.json", (route) =>
      route.fulfill({
        json: {
          version: 1,
          packs: roles.map((role) => ({
            ...role,
            items: [
              {
                id: "selection-fixture",
                kind: mediaKind,
                name: `${role.name}测试${mediaName}`,
                category: "日常",
                tags: ["你好"],
                url: `/media-packs/${role.id}/${mediaKind === "image" ? "images" : "stickers"}/selection-fixture.png`,
              },
            ],
          })),
        },
      }),
    );
    await openConversation(page);
    await info(page);
    await page.getByRole("switch", { name: "会话宠物", exact: true }).click();
    const selectPet = async (name: string) => {
      await page.getByRole("button", { name: "更换宠物", exact: true }).click();
      await page
        .getByRole("button", { name: `选择${name}`, exact: true })
        .click();
      await expect(
        page.getByRole("dialog", { name: "更换宠物", exact: true }),
      ).toHaveCount(0);
      await expect(page.locator(".pet-current strong")).toHaveText(name);
    };
    await selectPet("霓音");

    const library = page.getByRole("dialog", {
      name: `信息伙伴的${libraryName}`,
      exact: true,
    });
    const auto = library.locator(".persona-pack-auto");
    const none = library.locator(".persona-pack-none");
    const saved = () =>
      page.evaluate(async () => {
        const path = "/src/data/db/index.ts";
        const { db } = await import(/* @vite-ignore */ path);
        const persona = await db.personas.get("info-persona");
        const chat = await db.conversations.get("info-chat");
        return { choices: persona?.mediaPackIds, petId: chat?.chatPetId };
      });
    const openLibrary = async () => {
      await page
        .getByRole("button", {
          name: `管理信息伙伴的${libraryName}`,
          exact: true,
        })
        .click();
      await expect(library).toBeVisible();
      await expect(
        library.getByRole("button", { name: "刷新内置素材", exact: true }),
      ).toBeEnabled();
    };
    const save = async () => {
      await library
        .getByRole("button", { name: "保存素材", exact: true })
        .click();
      await expect(library).toBeHidden();
    };
    const reload = async () => {
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(
        page.getByRole("heading", { name: "聊天信息", exact: true }),
      ).toBeVisible();
    };

    await openLibrary();
    await expect(auto).toHaveAttribute("aria-pressed", "true");
    await expect(library.locator(".persona-media-name")).toHaveText(
      `霓音测试${mediaName}`,
    );
    expect((await saved()).choices).toBeUndefined();

    await library
      .locator(".persona-pack-card")
      .filter({ hasText: "雪铃" })
      .click();
    await expect(library.locator(".persona-media-name")).toHaveText(
      `雪铃测试${mediaName}`,
    );
    await save();
    await reload();
    await openLibrary();
    await expect(auto).toHaveAttribute("aria-pressed", "false");
    await expect(library.locator(".persona-pack-card.selected")).toContainText(
      "雪铃",
    );
    await expect(library.locator(".persona-media-name")).toHaveText(
      `雪铃测试${mediaName}`,
    );
    expect((await saved()).choices).toEqual({
      image: mediaKind === "image" ? "character-snowbell" : "conversation-pet",
      sticker:
        mediaKind === "sticker" ? "character-snowbell" : "conversation-pet",
    });
    await library.getByRole("button", { name: "取消", exact: true }).click();

    await selectPet("暮星");
    await openLibrary();
    await expect(library.locator(".persona-pack-card.selected")).toContainText(
      "雪铃",
    );
    await expect(library.locator(".persona-media-name")).toHaveText(
      `雪铃测试${mediaName}`,
    );
    expect((await saved()).petId).toBe("character-dusk-star");

    await none.click();
    await save();
    await reload();
    await openLibrary();
    await expect(none).toHaveAttribute("aria-pressed", "true");
    await expect(auto).toHaveAttribute("aria-pressed", "false");
    await expect(library.locator(".persona-media-tile")).toHaveCount(0);
    expect((await saved()).choices).toEqual(
      mediaKind === "image"
        ? { sticker: "conversation-pet" }
        : { image: "conversation-pet" },
    );

    await auto.click();
    await expect(library.locator(".persona-media-name")).toHaveText(
      `暮星测试${mediaName}`,
    );
    await save();
    await reload();
    await openLibrary();
    await expect(auto).toHaveAttribute("aria-pressed", "true");
    await expect(library.locator(".persona-media-section-title")).toContainText(
      "跟随会话宠物 · 暮星",
    );
    await expect(library.locator(".persona-media-name")).toHaveText(
      `暮星测试${mediaName}`,
    );
    expect(await saved()).toEqual({
      choices: { image: "conversation-pet", sticker: "conversation-pet" },
      petId: "character-dusk-star",
    });
    expect(errors).toEqual([]);
  });
}

for (const width of [320, 390]) {
  test(`${width}px 聊天信息首个宠物缩略图在统一画框中居中`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openConversation(page);
    await info(page);
    await page.getByRole("switch", { name: "会话宠物", exact: true }).click();
    await page.getByRole("button", { name: "更换宠物", exact: true }).click();
    const first = page.locator(".pet-option").first();
    await expect(first).toBeVisible();
    await expect(first.locator("img")).toBeVisible();
    await expect
      .poll(() =>
        first
          .locator("img")
          .evaluate((image) => (image as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
    await expect
      .poll(() =>
        page
          .locator(".pet-option img")
          .evaluateAll((images) =>
            images.every(
              (image) =>
                (image as HTMLImageElement).complete &&
                (image as HTMLImageElement).naturalWidth > 0,
            ),
          ),
      )
      .toBe(true);
    await page
      .locator(".pet-option img")
      .evaluateAll((images) =>
        Promise.all(
          images.map((image) => (image as HTMLImageElement).decode()),
        ),
      );
    const bounds = await first.evaluate((option) => {
      const box = option.getBoundingClientRect();
      const preview = option
        .querySelector(".pet-preview")!
        .getBoundingClientRect();
      const image = option.querySelector("img")!.getBoundingClientRect();
      return {
        center: Math.abs(box.x + box.width / 2 - preview.x - preview.width / 2),
        width: image.width / preview.width,
        height: image.height / preview.height,
      };
    });
    expect(bounds.center).toBeLessThanOrEqual(1);
    expect(bounds.width).toBe(4);
    expect(bounds.height).toBe(2);
    await page
      .getByRole("dialog", { name: "更换宠物", exact: true })
      .screenshot({
        path: `.cache/conversation-info-pets-${width}.png`,
        animations: "disabled",
      });
  });
}

test("联系人统一展示伙伴和群聊，新建编辑返回联系人并能直接进入群聊", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openConversation(page);
  await page.getByRole("link", { name: "返回聊天列表", exact: true }).click();
  await expect(page).toHaveURL(/\/chats$/);
  await page
    .getByRole("navigation", { name: "移动端导航" })
    .getByRole("link", { name: "联系人", exact: true })
    .click();
  const contacts = page.getByLabel("AI 联系人", { exact: true });
  await expect(
    contacts.getByRole("region", { name: "AI 伙伴", exact: true }),
  ).toBeVisible();
  await expect(
    contacts.getByRole("region", { name: "群聊", exact: true }),
  ).toBeVisible();
  await expect(contacts.getByText("暂无群聊", { exact: true })).toBeVisible();
  await contacts.getByRole("link", { name: "创建群聊", exact: true }).click();
  await page.getByLabel("群聊名称", { exact: true }).fill("联系人讨论组");
  await page.locator(".persona-choice").filter({ hasText: "信息伙伴" }).click();
  await page.getByRole("button", { name: "保存群聊", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\?panel=contacts$/);
  await expect(
    contacts.getByRole("button", { name: "与信息伙伴聊天", exact: true }),
  ).toBeVisible();
  await expect(
    contacts.getByRole("button", { name: "进入联系人讨论组", exact: true }),
  ).toBeVisible();
  await contacts.getByLabel("搜索联系人", { exact: true }).fill("讨论组");
  await expect(
    contacts.getByRole("button", { name: "与信息伙伴聊天", exact: true }),
  ).toHaveCount(0);
  await contacts
    .getByRole("link", { name: "编辑联系人讨论组", exact: true })
    .click();
  await expect(page.locator(".page-swipe-current > .topbar")).toHaveCount(0);
  await page.getByRole("link", { name: "返回联系人", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\?panel=contacts$/);
  await contacts
    .getByRole("link", { name: "编辑联系人讨论组", exact: true })
    .click();
  await page.getByLabel("群聊名称", { exact: true }).fill("联系人讨论组已编辑");
  await page.getByRole("button", { name: "保存群聊", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\?panel=contacts$/);
  await contacts
    .getByRole("button", { name: "进入联系人讨论组已编辑", exact: true })
    .click();
  await expect(page.locator(".conversation-title h1")).toHaveText(
    "联系人讨论组已编辑",
  );
});
