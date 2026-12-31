import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { mockWorkspaceAccount } from "./workspace-account";

async function visit(page: Page, path: string) {
  await page.evaluate(async (target) => {
    const routerPath = "/src/app/router.ts";
    const { router } = await import(/* @vite-ignore */ routerPath);
    await router.push(target);
  }, path);
  await expect(page).toHaveURL(new RegExp(`${path}$`), { timeout: 45000 });
  await expect(page.locator(".loading-state")).toHaveCount(0);
  await expect(page.locator("#main-content > *").first()).toBeVisible();
}

async function clearStoredBlobMime(page: Page, mimeType: string) {
  return page.evaluate(async (expectedMime) => {
    const databasePath = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ databasePath);
    const records = (await db.media.toArray()) as {
      id: string;
      mimeType: string;
      blob: Blob;
    }[];
    const matches = records.filter(
      (record) => record.mimeType === expectedMime,
    );
    if (matches.length !== 1)
      throw new Error(
        "Expected one stored fixture with the selected MIME type.",
      );
    const record = matches[0]!;
    await db.media.update(record.id, {
      blob: record.blob.slice(0, record.blob.size, ""),
    });
    const stored = await db.media.get(record.id);
    return {
      mimeType: stored.mimeType,
      blobType: stored.blob.type,
      size: stored.blob.size,
    };
  }, mimeType);
}

async function expectMediaControlsBesideSend(page: Page) {
  const image = await page
    .getByRole("button", { name: "添加图片", exact: true })
    .boundingBox();
  const camera = await page
    .getByRole("button", { name: "拍照", exact: true })
    .boundingBox();
  const sticker = await page
    .getByRole("button", { name: "打开表情包", exact: true })
    .boundingBox();
  const send = await page
    .getByRole("button", { name: "发送消息", exact: true })
    .boundingBox();
  expect(image).not.toBeNull();
  expect(camera).not.toBeNull();
  expect(sticker).not.toBeNull();
  expect(send).not.toBeNull();
  expect(image!.x + image!.width).toBeLessThanOrEqual(camera!.x);
  expect(camera!.x + camera!.width).toBeLessThanOrEqual(sticker!.x);
  expect(sticker!.x + sticker!.width).toBeLessThanOrEqual(send!.x);
  expect(send!.x - sticker!.x - sticker!.width).toBeLessThan(16);
  expect(
    Math.abs(image!.y + image!.height / 2 - send!.y - send!.height / 2),
  ).toBeLessThan(3);
  expect(
    Math.abs(sticker!.y + sticker!.height / 2 - send!.y - send!.height / 2),
  ).toBeLessThan(3);
  expect(
    Math.abs(camera!.y + camera!.height / 2 - send!.y - send!.height / 2),
  ).toBeLessThan(3);
}

test("手机图文发送、表情导入、刷新保留和长按删除", async ({ page }) => {
  test.setTimeout(300000);
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(120000);
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const requests: { messages: { role: string; content: unknown }[] }[] = [];
  await page.route("https://example.com/**", async (route) => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "*",
          "access-control-allow-methods": "*",
        },
      });
      return;
    }
    requests.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      headers: { "access-control-allow-origin": "*" },
      body: 'data: {"choices":[{"delta":{"content":"图片已收到，欢迎继续聊天。"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    });
  });
  await page.goto("/chats", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".profile-entry h1")).toBeVisible({
    timeout: 120000,
  });
  await page.evaluate(async () => {
    const repositoryPath = "/src/data/repositories/index.ts";
    const credentialsPath = "/src/core/security/credentials.ts";
    const { repository } = await import(/* @vite-ignore */ repositoryPath);
    const { credentials } = await import(/* @vite-ignore */ credentialsPath);
    const now = Date.now();
    await repository.saveConnection({
      id: "media-connection",
      providerType: "openai",
      displayName: "图片测试",
      baseUrl: "https://example.com/v1",
      apiKeyRef: "media-key",
      defaultModel: "vision-model",
      enabled: true,
      supportsImages: true,
      requestTimeoutMs: 120000,
      maxRetries: 0,
      createdAt: now,
      updatedAt: now,
    });
    await credentials.set("media-key", "sk-local-media-ui-test-no-real-secret");
    await repository.savePersona({
      id: "media-persona",
      name: "图片伙伴",
      avatar: "图",
      description: "",
      systemPrompt: "简洁回复",
      connectionId: "media-connection",
      model: "vision-model",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: true,
      createdAt: now,
      updatedAt: now,
    });
    await repository.createConversation({
      id: "media-chat",
      kind: "private",
      title: "图片伙伴",
      personaId: "media-persona",
      createdAt: now,
      lastMessageAt: now,
    });
    window.dispatchEvent(new Event("stellatalk:changed"));
  });
  await visit(page, "/chats/media-chat");
  await expect(
    page.getByRole("button", { name: "添加图片", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "打开表情包", exact: true }),
  ).toBeVisible();
  await expectMediaControlsBesideSend(page);
  await page.setViewportSize({ width: 1365, height: 900 });
  await expectMediaControlsBesideSend(page);
  await page.setViewportSize({ width: 320, height: 720 });
  await expectMediaControlsBesideSend(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = 160;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#d9eadf";
    context.fillRect(0, 0, 240, 160);
    context.fillStyle = "#34654b";
    context.font = "26px sans-serif";
    context.fillText("StellaTalk", 45, 90);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  const photo = {
    name: "1000050526.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(png, "base64"),
  };
  await page.getByLabel("选择聊天图片", { exact: true }).setInputFiles(photo);
  await expect(page.getByLabel("待发送附件")).toBeVisible();
  await page.getByRole("button", { name: "移除附件 1", exact: true }).click();
  await expect(page.getByLabel("待发送附件")).toHaveCount(0);
  const deviceImages = [
    {
      name: "BMP转换.bmp",
      data: "Qk1GAAAAAAAAADYAAAAoAAAAAgAAAAIAAAABABgAAAAAABAAAADEDgAAxA4AAAAAAAAAAAAANiJ4NiJ4AAA2Ing2IngAAA==",
    },
    {
      name: "AVIF转换.avif",
      data: "AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAJQAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAAAgAAAAIAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBAAwAAAAAE2NvbHJuY2x4AAEADQAGgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAALW1kYXQSAAoIGAA2iAhoNCAyFxTHh4ZlAgggnkAAAJBLsrmsYuhh7o3A",
    },
  ];
  for (const fixture of deviceImages) {
    await page.getByLabel("选择聊天图片", { exact: true }).setInputFiles({
      name: fixture.name,
      mimeType: "application/octet-stream",
      buffer: Buffer.from(fixture.data, "base64"),
    });
    await expect(page.getByLabel("待发送附件")).toBeVisible();
    const storedType = await page.evaluate(async (name) => {
      const databasePath = "/src/data/db/index.ts";
      const { db } = await import(/* @vite-ignore */ databasePath);
      const records = await db.media.toArray();
      return records.find((record: { name: string }) =>
        record.name.startsWith(name.split(".")[0]!),
      )?.mimeType;
    }, fixture.name);
    expect(storedType).toMatch(/^image\/(?:webp|png)$/);
    await page.getByRole("button", { name: "移除附件 1", exact: true }).click();
    await expect(page.getByLabel("待发送附件")).toHaveCount(0);
  }
  const [cameraPicker] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "拍照", exact: true }).click(),
  ]);
  expect(await cameraPicker.element().getAttribute("capture")).toBe(
    "environment",
  );
  await cameraPicker.setFiles({ ...photo, name: "拍照图片.png" });
  await expect(page.getByLabel("待发送附件")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "发送消息", exact: true }),
  ).toBeEnabled();
  expect(await clearStoredBlobMime(page, "image/png")).toEqual({
    mimeType: "image/png",
    blobType: "",
    size: photo.buffer.length,
  });
  expect(requests).toHaveLength(0);
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message-assistant.message-sent")).toHaveCount(1);
  await expect(page.locator(".message-user .message-media img")).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(
    requests[0]!.messages.find((message) => message.role === "user")!.content,
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "image_url",
        image_url: { url: expect.stringMatching(/^data:image\/png;base64,/) },
      }),
    ]),
  );
  expect(JSON.stringify(requests[0])).toContain(`data:image/png;base64,${png}`);
  await expect(page.getByLabel("待发送附件")).toHaveCount(0);
  const thumbnail = page.locator(".message-user .message-media img");
  await thumbnail.click();
  const preview = page.getByRole("dialog", { name: "图片预览", exact: true });
  await expect(preview).toBeVisible();
  await expect(preview).toHaveCSS("background-color", "rgb(0, 0, 0)");
  await expect(preview.locator(".media-full-preview")).toHaveCSS(
    "object-fit",
    "contain",
  );
  await expect(preview.locator(".dialog-header,h2")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "关闭图片预览", exact: true }),
  ).toBeFocused();
  for (const size of [
    { width: 390, height: 844 },
    { width: 1365, height: 900 },
  ]) {
    await page.setViewportSize(size);
    const bounds = await preview.boundingBox();
    expect(bounds).toEqual({ x: 0, y: 0, ...size });
    for (const name of ["关闭图片预览", "保存图片"]) {
      const control = await page
        .getByRole("button", { name, exact: true })
        .boundingBox();
      expect(control).not.toBeNull();
      expect(control!.x).toBeGreaterThanOrEqual(0);
      expect(control!.y).toBeGreaterThanOrEqual(0);
      expect(control!.x + control!.width).toBeLessThanOrEqual(size.width);
      expect(control!.y + control!.height).toBeLessThanOrEqual(size.height);
    }
    await page.screenshot({
      path: `artifacts/media-preview/preview-${size.width}.png`,
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "保存图片", exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("拍照图片.png");
  const downloaded = await download.path();
  expect(downloaded).not.toBeNull();
  expect(await readFile(downloaded!)).toEqual(photo.buffer);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(thumbnail).toBeFocused();
  await expect(page).toHaveURL(/\/chats\/media-chat$/);
  await thumbnail.press("Enter");
  await expect(preview).toBeVisible();
  await page.getByRole("button", { name: "关闭图片预览", exact: true }).click();
  await expect(preview).toHaveCount(0);
  await expect(thumbnail).toBeFocused();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".message-user .message-media img")).toBeVisible();
  expect(
    await page
      .locator(".message-user .message-media img")
      .evaluate((image: HTMLImageElement) => image.naturalWidth),
  ).toBe(240);

  await page.getByRole("button", { name: "打开表情包", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\/media-chat\/stickers\/system$/);
  await expect(page.getByRole("region", { name: "表情面板" })).toBeVisible();
  await page.getByRole("button", { name: "插入 😊", exact: true }).click();
  await expect(page.getByLabel("聊天消息", { exact: true })).toHaveValue("😊");
  await page.getByRole("button", { name: "我的表情", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\/media-chat\/stickers\/mine$/);
  await expect(page.getByLabel("聊天消息", { exact: true })).toHaveValue("😊");
  await page
    .getByLabel("导入表情文件", { exact: true })
    .setInputFiles({ ...photo, name: "123456.png" });
  await expect(
    page.getByRole("button", { name: "添加表情 123456", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "添加表情 123456", exact: true })
    .click();
  await expect(page.getByLabel("待发送附件")).toBeVisible();
  await expect(page.getByRole("region", { name: "表情面板" })).toBeVisible();
  await page.getByRole("button", { name: "系统表情", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\/media-chat\/stickers\/system$/);
  await expect(page.getByLabel("待发送附件")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/chats\/media-chat$/);
  await expect(page.getByLabel("待发送附件")).toBeVisible();
  await expect(page.getByLabel("聊天消息", { exact: true })).toHaveValue("😊");
  await page.getByLabel("聊天消息", { exact: true }).fill("一起开心一下");
  expect(await clearStoredBlobMime(page, "image/png")).toEqual({
    mimeType: "image/png",
    blobType: "",
    size: photo.buffer.length,
  });
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message-assistant.message-sent")).toHaveCount(2);
  await expect(
    page.locator(".message-user .media-item.sticker img"),
  ).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[1]!.messages.at(-1)!.content).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "image_url",
        image_url: { url: expect.stringMatching(/^data:image\/png;base64,/) },
      }),
    ]),
  );
  expect(JSON.stringify(requests[1]!.messages.at(-1))).not.toContain("123456");

  await page.getByRole("button", { name: "打开表情包", exact: true }).click();
  await page.getByRole("button", { name: "我的表情", exact: true }).click();
  const gif = await readFile("tests/fixtures/background-loop.gif");
  await page.getByLabel("导入表情文件", { exact: true }).setInputFiles({
    name: "动画表情.gif",
    mimeType: "image/jpeg",
    buffer: gif,
  });
  await page
    .getByRole("button", { name: "添加表情 动画表情", exact: true })
    .click();
  expect(
    await page.evaluate(
      async (expectedUrl) => {
        const databasePath = "/src/data/db/index.ts";
        const { db } = await import(/* @vite-ignore */ databasePath);
        const saved = await db.personas.get("media-persona");
        return saved.mediaLibrary.some(
          (item: { url: string }) => item.url === expectedUrl,
        );
      },
      `data:image/gif;base64,${gif.toString("base64")}`,
    ),
  ).toBe(true);
  await expect(page.getByLabel("待发送附件")).toBeVisible();
  expect(await clearStoredBlobMime(page, "image/gif")).toEqual({
    mimeType: "image/gif",
    blobType: "",
    size: gif.length,
  });
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/chats\/media-chat$/);
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message-assistant.message-sent")).toHaveCount(3);
  expect(requests).toHaveLength(3);
  expect(requests[2]!.messages.at(-1)!.content).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "image_url",
        image_url: { url: expect.stringMatching(/^data:image\/png;base64,/) },
      }),
    ]),
  );
  expect(JSON.stringify(requests[2])).not.toContain("data:;base64,");
  expect(JSON.stringify(requests[2])).not.toContain("data:image/gif;base64,");
  await expect(
    page.locator(".message-user .media-item.sticker img").last(),
  ).toBeVisible();

  // Removing a bubble does not destroy a matching image referenced by the sticker library.
  await expect(page.locator('.conversation-typing[role="status"]')).toHaveCount(
    0,
  );
  const bubble = page.locator(".message-user").first().locator(".message-body");
  await bubble.scrollIntoViewIfNeeded();
  await expect(bubble).toBeInViewport();
  await bubble.dispatchEvent("pointerdown", {
    pointerId: 10,
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    clientX: 250,
    clientY: 180,
  });
  await expect(
    page.getByRole("menuitem", { name: "删除", exact: true }),
  ).toBeVisible();
  await bubble.dispatchEvent("pointerup", {
    pointerId: 10,
    pointerType: "touch",
    button: 0,
  });
  await page.getByRole("menuitem", { name: "删除", exact: true }).click();
  await expect(page.locator(".message-user")).toHaveCount(2);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".message-user")).toHaveCount(2);
  await page.getByRole("button", { name: "打开表情包", exact: true }).click();
  await page.getByRole("button", { name: "我的表情", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "添加表情 123456", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".sticker-tile img").first()).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/chats\/media-chat\/stickers\/mine$/);
  await expect(page.getByRole("region", { name: "表情面板" })).toBeVisible();
  await expect(page.locator(".sticker-tile img").first()).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: ".cache/media-mobile-stickers.png" });
  await page.setViewportSize({ width: 1365, height: 900 });
  await expectMediaControlsBesideSend(page);
  await page.screenshot({ path: ".cache/media-desktop-stickers.png" });
  await page.setViewportSize({ width: 390, height: 844 });

  await page.keyboard.press("Escape");
  await visit(page, "/settings/connections");
  await page.getByRole("button", { name: "编辑连接", exact: true }).click();
  await page.locator("#connection-images").uncheck();
  await page.getByRole("button", { name: "保存连接", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await visit(page, "/chats/media-chat");
  await page.getByLabel("选择聊天图片", { exact: true }).setInputFiles(photo);
  await page.getByLabel("聊天消息", { exact: true }).fill("请描述图片");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".composer-error")).toContainText("需要图片理解");
  await expect(page.getByLabel("待发送附件")).toBeVisible();
  await expect(page.getByLabel("聊天消息", { exact: true })).toHaveValue(
    "请描述图片",
  );
  expect(requests).toHaveLength(3);
  await expect(page.locator(".message-user")).toHaveCount(2);
  await page.getByRole("button", { name: "移除附件 1", exact: true }).click();
  await page.getByRole("button", { name: "打开表情包", exact: true }).click();
  await page.getByRole("button", { name: "我的表情", exact: true }).click();
  await page
    .getByRole("button", { name: "添加表情 123456", exact: true })
    .click();
  await page.getByLabel("聊天消息", { exact: true }).fill("");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".composer-error")).toContainText("发送图片或表情");
  await expect(page.getByLabel("待发送附件")).toBeVisible();
  await expect(page.locator(".message-assistant.message-sent")).toHaveCount(3);
  await expect(page.locator(".message-user")).toHaveCount(2);
  expect(requests).toHaveLength(3);
});
