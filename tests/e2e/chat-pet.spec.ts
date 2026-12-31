import { test, expect, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";
import { CONVERSATION_PETS } from "../../src/core/pet/catalog";
import { readFileSync } from "node:fs";

const petName = "会话宠物，轻点互动，拖动换位置";

test("公共八帧宠物保留动作图集和内置改名，断网刷新仍可显示", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 820 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await seedConversations(page);
  const image = readFileSync("src/assets/pets/character-dusk-star.png");
  let offline = false;
  await page.route("**/media-packs/pets/**", (route) => {
    const headers = { "access-control-allow-origin": "*" };
    if (offline)
      return route.fulfill({ status: 503, headers, body: "offline" });
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("manifest.json")) {
      expect(url.searchParams.get("includeAtlas")).toBe("true");
      return route.fulfill({
        headers,
        json: {
          version: 1,
          builtins: [
            {
              id: "character-dusk-star",
              name: "暮星目录新名字",
              layout: "atlas",
              revision: 1,
            },
          ],
          items: [
            {
              id: "shared-motion",
              name: "公共动作宠物",
              layout: "atlas",
              width: 1536,
              height: 768,
              updatedAt: "2026-11-20T00:00:00Z",
              imageUrl: "/media-packs/pets/shared-motion/image?v=abcdef12",
            },
          ],
        },
      });
    }
    return route.fulfill({ headers, contentType: "image/png", body: image });
  });
  await setPetEnabled(page, true);
  await page.getByRole("button", { name: "更多对话操作", exact: true }).click();
  await page.getByRole("button", { name: "更换宠物", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "更换宠物", exact: true });
  await expect(
    picker.getByRole("button", { name: "选择暮星目录新名字", exact: true }),
  ).toBeVisible();
  await picker.getByRole("button", { name: "公共", exact: true }).click();
  const option = picker.getByRole("button", {
    name: "选择公共宠物公共动作宠物",
    exact: true,
  });
  await expect(option.locator(".pet-preview")).toHaveClass(/is-atlas/);
  await option.click();
  await expect(picker).toHaveCount(0);
  const saved = await page.evaluate(async () => {
    const path = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ path);
    return db.conversations.get("pet-chat");
  });
  expect(saved?.customChatPet).toMatchObject({
    name: "公共动作宠物",
    layout: "atlas",
    catalogId: "shared-motion",
    source: "shared",
  });
  offline = true;
  await page.getByRole("link", { name: "返回对话", exact: true }).click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expectPetBounds(page);
  await expect(page.locator(".conversation-pet .pet-sprite")).not.toHaveClass(
    /is-single/,
  );
  await expect(page.locator(".conversation-pet img")).toHaveAttribute(
    "src",
    /^data:image\//,
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(page.locator(".conversation-pet .pet-sprite")).toHaveClass(
    /is-walking/,
    { timeout: 11000 },
  );
});

test("男女宠物分类与十一位男性动作图集在手机桌面可选、刷新持久化并完整显示", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 800 });
  await seedConversations(page);
  await setPetEnabled(page, true);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page
      .getByRole("button", { name: "更多对话操作", exact: true })
      .click();
    await page.getByRole("button", { name: "更换宠物", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "更换宠物", exact: true });
    await dialog.getByRole("button", { name: "男性角色", exact: true }).click();
    await expect(dialog.locator(".pet-option")).toHaveCount(11);
    await expect(dialog.locator(".pet-preview.is-atlas")).toHaveCount(11);
    await expect(
      dialog.getByRole("button", { name: "选择暮星", exact: true }),
    ).toHaveCount(0);
    expect(
      await dialog.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `artifacts/chat-pet/male-picker-${width}.png`,
      animations: "disabled",
    });
    await dialog.getByRole("searchbox").fill("谢观澜");
    await expect(dialog.locator(".pet-option")).toHaveCount(1);
    await dialog
      .getByRole("button", { name: "选择谢观澜", exact: true })
      .click();
    await page.getByRole("link", { name: "返回对话", exact: true }).click();
    const stage = page.locator(".conversation-pet");
    await expect(stage).toHaveAttribute("data-pet-id", "character-xieguanlan");
    await expect(stage.locator(".pet-sprite")).not.toHaveClass(/is-single/);
    await expect(stage).toHaveAttribute("data-state", "sit");
    expect(
      await stage.locator(".pet-atlas").evaluate((image: HTMLImageElement) => ({
        width: image.naturalWidth,
        height: image.naturalHeight,
      })),
    ).toEqual({ width: 1536, height: 768 });
    await expectPetBounds(page);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(stage).toHaveAttribute("data-pet-id", "character-xieguanlan");
    await expectPetBounds(page);
    await page.screenshot({
      path: `artifacts/chat-pet/male-chat-${width}.png`,
      animations: "disabled",
    });
  }
  await page.getByRole("button", { name: "更多对话操作", exact: true }).click();
  await page.getByRole("button", { name: "更换宠物", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "更换宠物", exact: true });
  await dialog.getByRole("button", { name: "女性角色", exact: true }).click();
  await expect(dialog.locator(".pet-option")).toHaveCount(13);
  await expect(dialog.locator(".pet-preview.is-atlas")).toHaveCount(13);
  await dialog.getByRole("button", { name: "选择暮星", exact: true }).click();
  await page.getByRole("link", { name: "返回对话", exact: true }).click();
  await expect(page.locator(".conversation-pet")).toHaveAttribute(
    "data-pet-id",
    "character-dusk-star",
  );
});


test.beforeEach(async ({ page }) => {
  await page.route("**/media-packs/pets/manifest.json*", (route) =>
    route.fulfill({
      status: 503,
      headers: { "access-control-allow-origin": "*" },
      body: "Unavailable",
    }),
  );
});

async function seedConversations(page: Page) {
  await mockWorkspaceAccount(page);
  await page.goto("/chats", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".profile-entry h1")).toHaveText("我", {
    timeout: 60000,
  });
  await page.evaluate(async () => {
    const databasePath = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ databasePath);
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(db.name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(
          ["ai_connections", "personas", "conversations", "messages"],
          "readwrite",
        );
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        const now = Date.now();
        transaction.objectStore("ai_connections").put({
          id: "pet-connection",
          providerType: "openai",
          displayName: "宠物布局测试连接",
          baseUrl: "https://example.test/v1",
          apiKeyRef: "pet-test-key",
          defaultModel: "deepseek-flash",
          enabled: true,
          requestTimeoutMs: 120000,
          maxRetries: 0,
          createdAt: now,
          updatedAt: now,
        });
        for (const [id, name] of [
          ["pet-chat", "宠物试用伙伴"],
          ["quiet-chat", "安静伙伴"],
        ]) {
          const personaId = id + "-persona";
          transaction.objectStore("personas").put({
            id: personaId,
            name,
            avatar: id === "pet-chat" ? "猫" : "静",
            description: "",
            systemPrompt: "简洁回复",
            connectionId: "pet-connection",
            model: "deepseek-flash",
            temperature: 0.7,
            maxOutputTokens: 1024,
            memoryEnabled: true,
            createdAt: now,
            updatedAt: now,
          });
          transaction.objectStore("conversations").put({
            id,
            kind: "private",
            title: name,
            personaId,
            createdAt: now,
            lastMessageAt: now,
          });
          transaction.objectStore("messages").put({
            id: id + "-greeting",
            conversationId: id,
            senderType: "assistant",
            senderPersonaId: personaId,
            content: "今天过得怎么样？我们可以一起聊一聊。",
            status: "sent",
            createdAt: now - 600000,
          });
        }
        for (let index = 0; index < 8; index++) {
          transaction.objectStore("messages").put({
            id: "pet-message-" + index,
            conversationId: "pet-chat",
            senderType: index % 2 ? "assistant" : "user",
            senderPersonaId: index % 2 ? "pet-chat-persona" : undefined,
            content:
              index === 5
                ? "这是一次长消息排版验证。\n" +
                  "聊天时也有一只小猫陪着，输入和阅读都应该保持顺畅。".repeat(
                    16,
                  )
                : index % 2
                  ? "记得照顾好自己，慢慢来。"
                  : "今天想和你分享一个小小的好消息。",
            status: "sent",
            createdAt: now - 300000 + index * 1000,
          });
        }
      });
    } finally {
      database.close();
    }
    window.dispatchEvent(new Event("stellatalk:changed"));
  });
  await expect(
    page.locator('.recent-main[href="/chats/pet-chat"]'),
  ).toBeVisible();
  await page.locator('.recent-main[href="/chats/pet-chat"]').click();
  await expect(page.locator(".conversation-header h1")).toHaveText(
    "宠物试用伙伴",
    {
      timeout: 60000,
    },
  );
}

async function setPetEnabled(page: Page, enabled: boolean) {
  await page.getByRole("button", { name: "更多对话操作", exact: true }).click();
  const toggle = page.getByRole("switch", { name: "会话宠物", exact: true });
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute("aria-checked")) !== String(enabled))
    await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", String(enabled));
  await expect(toggle).toBeEnabled();
  await page.getByRole("link", { name: "返回对话", exact: true }).click();
  await expect(page.locator(".conversation")).toBeVisible();
  if (enabled)
    await expect(page.getByRole("button", { name: petName })).toBeVisible();
  else await expect(page.locator(".conversation-pet")).toHaveCount(0);
}

async function selectPet(page: Page, petId: string) {
  const selected = CONVERSATION_PETS.find((pet) => pet.id === petId)!;
  await page.getByRole("button", { name: "更多对话操作", exact: true }).click();
  await page.getByRole("button", { name: "更换宠物", exact: true }).click();
  const choice = page.getByRole("button", {
    name: `选择${selected.name}`,
    exact: true,
  });
  await choice.click();
  await expect(
    page.getByRole("dialog", { name: "更换宠物", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "返回对话", exact: true }).click();
  await expect(page.locator(".conversation-pet")).toHaveAttribute(
    "data-pet-id",
    petId,
  );
  await expectPetBounds(page);
}

async function expectPetBounds(page: Page) {
  const pet = page.getByRole("button", { name: petName, exact: true });
  await expect(pet).toBeVisible();
  const bounds = await pet.evaluate((element) => {
    const rect = (item: Element) => {
      const box = item.getBoundingClientRect();
      return {
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
      };
    };
    return {
      pet: rect(element),
      stage: rect(element.closest(".conversation-message-area")!),
      composer: rect(document.querySelector(".composer-area")!),
      header: rect(document.querySelector(".conversation-header")!),
      horizontalOverflow:
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    };
  });
  expect(bounds.pet.width).toBeGreaterThanOrEqual(44);
  expect(bounds.pet.width).toBeLessThanOrEqual(200);
  expect(bounds.pet.height).toBeLessThanOrEqual(200);
  expect(bounds.pet.left).toBeGreaterThanOrEqual(bounds.stage.left - 1);
  expect(bounds.pet.right).toBeLessThanOrEqual(bounds.stage.right + 1);
  expect(bounds.pet.top).toBeGreaterThanOrEqual(bounds.stage.top - 1);
  expect(bounds.pet.bottom).toBeLessThanOrEqual(bounds.stage.bottom + 1);
  expect(bounds.pet.top).toBeGreaterThanOrEqual(bounds.header.bottom - 1);
  expect(bounds.pet.bottom).toBeLessThanOrEqual(bounds.composer.top + 1);
  expect(bounds.horizontalOverflow).toBe(false);
}

test("320px 公共宠物保存离线快照，自定义可取消、保存并切回内置", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await seedConversations(page);
  const pixels = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const paint = canvas.getContext("2d")!;
    paint.fillStyle = "#c6b0e9";
    paint.beginPath();
    paint.arc(64, 68, 48, 0, Math.PI * 2);
    paint.fill();
    paint.beginPath();
    paint.moveTo(22, 48);
    paint.lineTo(22, 8);
    paint.lineTo(50, 32);
    paint.fill();
    paint.beginPath();
    paint.moveTo(78, 32);
    paint.lineTo(106, 8);
    paint.lineTo(106, 48);
    paint.fill();
    paint.fillStyle = "#43315d";
    paint.fillRect(42, 58, 7, 10);
    paint.fillRect(79, 58, 7, 10);
    paint.fillRect(60, 78, 9, 5);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  const image = Buffer.from(pixels, "base64");
  let offline = false;
  await page.route("**/media-packs/pets/**", (route) => {
    const headers = { "access-control-allow-origin": "*" };
    if (offline)
      return route.fulfill({ status: 503, headers, body: "offline" });
    return route.request().url().includes("manifest.json")
      ? route.fulfill({
          headers,
          json: {
            version: 1,
            items: [
              {
                id: "shared-cat",
                name: "公共紫猫",
                width: 128,
                height: 128,
                updatedAt: "2026-11-19T00:00:00Z",
                imageUrl: "/media-packs/pets/shared-cat/image?v=abcdef12",
              },
            ],
          },
        })
      : route.fulfill({ headers, contentType: "image/png", body: image });
  });
  const saved = () =>
    page.evaluate(async () => {
      const path = "/src/data/db/index.ts";
      const { db } = await import(/* @vite-ignore */ path);
      return db.conversations.get("pet-chat");
    });
  const picker = page.getByRole("dialog", { name: "更换宠物", exact: true });
  const openPicker = async () => {
    await page.getByRole("button", { name: "更换宠物", exact: true }).click();
    await expect(picker).toBeVisible();
  };
  const noOverflow = async () => {
    expect(
      await picker.evaluate((node) => {
        const box = node.getBoundingClientRect();
        return (
          node.scrollWidth <= node.clientWidth &&
          box.left >= 0 &&
          box.right <= 321
        );
      }),
    ).toBe(true);
  };
  await setPetEnabled(page, true);
  await page.getByRole("button", { name: "更多对话操作", exact: true }).click();
  await openPicker();
  await picker.getByRole("button", { name: "公共", exact: true }).click();
  await expect(
    picker.getByRole("button", { name: "选择公共宠物公共紫猫", exact: true }),
  ).toBeVisible();
  await noOverflow();
  await page.screenshot({ path: "artifacts/chat-pet/public-picker-320.png" });
  await picker
    .getByRole("button", { name: "选择公共宠物公共紫猫", exact: true })
    .click();
  await expect(picker).toHaveCount(0);
  expect((await saved())?.customChatPet).toMatchObject({
    name: "公共紫猫",
    source: "shared",
    catalogId: "shared-cat",
    layout: "single",
    image: expect.stringMatching(/^data:image\/(png|webp);base64,/),
  });
  offline = true;
  await page.getByRole("link", { name: "返回对话", exact: true }).click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expectPetBounds(page);
  await expect(page.locator(".conversation-pet .pet-sprite")).toHaveClass(
    /is-single/,
  );
  await expect(page.locator(".conversation-pet img")).toHaveAttribute(
    "src",
    /^data:image\//,
  );
  await page.screenshot({ path: "artifacts/chat-pet/public-snapshot-320.png" });
  await page.getByRole("button", { name: "更多对话操作", exact: true }).click();
  await openPicker();
  await expect(
    picker.getByText("公共宠物暂时无法加载，仍可选择内置或自定义宠物。", {
      exact: true,
    }),
  ).toBeVisible();
  await picker.getByRole("button", { name: "自定义", exact: true }).click();
  const file = { name: "我的猫.png", mimeType: "image/png", buffer: image };
  await picker.getByLabel("宠物图片", { exact: true }).setInputFiles(file);
  await picker.getByLabel("宠物名字", { exact: true }).fill("取消的草稿");
  await picker.getByRole("button", { name: "关闭弹窗", exact: true }).click();
  expect((await saved())?.customChatPet?.name).toBe("公共紫猫");
  await openPicker();
  await picker.getByRole("button", { name: "自定义", exact: true }).click();
  await picker.getByLabel("宠物图片", { exact: true }).setInputFiles(file);
  await picker.getByLabel("宠物名字", { exact: true }).fill("我的透明猫");
  await expect(
    picker.getByRole("button", { name: "使用自定义宠物", exact: true }),
  ).toBeEnabled();
  await noOverflow();
  await page.screenshot({ path: "artifacts/chat-pet/custom-picker-320.png" });
  await picker
    .getByRole("button", { name: "使用自定义宠物", exact: true })
    .click();
  await expect(picker).toHaveCount(0);
  await expect(page.locator(".pet-current strong")).toHaveText("我的透明猫");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".pet-current strong")).toHaveText("我的透明猫");
  await page.getByRole("link", { name: "返回对话", exact: true }).click();
  await expectPetBounds(page);
  await selectPet(page, "character-dusk-star");
  expect((await saved())?.customChatPet).toBeUndefined();
});

test("宠物选择平时收敛，关闭弹窗和返回后保留选择", async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 320, height: 780 });
  await seedConversations(page);
  await setPetEnabled(page, true);
  await page.getByRole("button", { name: "更多对话操作", exact: true }).click();
  await expect(page.locator(".pet-options")).toHaveCount(0);
  await expect(page.locator(".pet-current strong")).toHaveText("暮星");
  await page.getByRole("button", { name: "更换宠物", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "更换宠物", exact: true });
  await picker.getByRole("searchbox", { name: "搜索宠物" }).fill("霓音");
  await expect(
    picker.getByRole("button", { name: "选择霓音", exact: true }),
  ).toBeVisible();
  await picker.getByRole("button", { name: "关闭弹窗", exact: true }).click();
  await expect(picker).toHaveCount(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".pet-current strong")).toHaveText("暮星");
  await expect(page.locator(".pet-options")).toHaveCount(0);
  await page.screenshot({
    path: "artifacts/chat-pet/current-320.png",
    fullPage: true,
  });
});

test("会话宠物按需加载、开关持久化且仅作用于当前会话", async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 390, height: 844 });
  const petRequests: string[] = [];
  page.on("request", (request) => {
    if (/\/character-dusk-star[^/]*\.png(?:\?|$)/i.test(request.url()))
      petRequests.push(request.url());
  });
  await seedConversations(page);
  await expect(page.locator(".conversation-pet")).toHaveCount(0);
  expect(petRequests).toHaveLength(0);
  await setPetEnabled(page, true);
  await expectPetBounds(page);
  expect(petRequests.length).toBeGreaterThan(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expectPetBounds(page);

  await page.goto("/chats/quiet-chat", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".conversation-header h1")).toHaveText("安静伙伴");
  await expect(page.locator(".conversation-pet")).toHaveCount(0);
  await page.getByRole("button", { name: "更多对话操作", exact: true }).click();
  await expect(
    page.getByRole("switch", { name: "会话宠物", exact: true }),
  ).toHaveAttribute("aria-checked", "false");
  await page.goto("/chats/pet-chat", { waitUntil: "domcontentloaded" });
  await expectPetBounds(page);
  await setPetEnabled(page, false);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".conversation")).toBeVisible();
  await expect(page.locator(".conversation-pet")).toHaveCount(0);
});

test("人物放大后可独立选择和持久化，各屏幕下保持完整显示", async ({ page }) => {
  test.setTimeout(120000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await seedConversations(page);
  await setPetEnabled(page, true);
  const stage = page.locator(".conversation-pet");
  const pet = page.getByRole("button", { name: petName, exact: true });
  const lastPet = CONVERSATION_PETS.at(-1)!;
  for (const selected of CONVERSATION_PETS) {
    await page
      .getByRole("button", { name: "更多对话操作", exact: true })
      .click();
    await page.getByRole("button", { name: "更换宠物", exact: true }).click();
    await page
      .getByRole("button", { name: `选择${selected.name}`, exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "更换宠物", exact: true }),
    ).toHaveCount(0);
    await page.getByRole("link", { name: "返回对话", exact: true }).click();
    await expect(stage).toHaveAttribute("data-pet-id", selected.id);
    await expect(pet).toBeVisible();
    expect(
      await stage
        .locator('[data-atlas="base"]')
        .evaluate((image: HTMLImageElement) => ({
          width: image.naturalWidth,
          height: image.naturalHeight,
        })),
    ).toEqual(
      { width: 1536, height: 768 },
    );
    for (const width of [320, 390, 768, 1366]) {
      await page.setViewportSize({ width, height: 844 });
      await expectPetBounds(page);
      const box = await pet.boundingBox();
      const expectedSize = width < 360 ? 160 : width >= 720 ? 200 : 184;
      expect(box!.width).toBe(expectedSize);
      expect(box!.height).toBe(expectedSize);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await expectPetBounds(page);
    await page.screenshot({
      path: `artifacts/chat-pet/role-${selected.id}-390.png`,
      animations: "disabled",
    });
  }
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(stage).toHaveAttribute("data-pet-id", lastPet.id);
  await expectPetBounds(page);
  await setPetEnabled(page, false);
  await setPetEnabled(page, true);
  await expect(stage).toHaveAttribute("data-pet-id", lastPet.id);
  await page.getByRole("button", { name: "更多对话操作", exact: true }).click();
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole("button", { name: "更换宠物", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "更换宠物", exact: true });
  await expect(
    picker.locator('[aria-label="宠物角色"] .pet-option'),
  ).toHaveCount(CONVERSATION_PETS.length);
  const lastChoice = picker.getByRole("button", {
    name: `选择${lastPet.name}`,
    exact: true,
  });
  await lastChoice.scrollIntoViewIfNeeded();
  await expect(lastChoice).toHaveAttribute("aria-pressed", "true");
  expect(
    await picker.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "artifacts/chat-pet/picker-320.png",
    animations: "disabled",
  });
  await picker.getByRole("button", { name: "关闭弹窗", exact: true }).click();
  await expect(page.locator(".pet-options")).toHaveCount(0);
  await expect(page.locator(".pet-current strong")).toHaveText(lastPet.name);
  await page.goto("/chats/quiet-chat");
  await expect(page.locator(".conversation")).toBeVisible();
  await expect(stage).toHaveCount(0);
});

test("会话宠物缩放与拖动始终避开输入区，键盘和弹层可正常使用", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 390, height: 844 });
  await seedConversations(page);
  await setPetEnabled(page, true);
  const pet = page.getByRole("button", { name: petName, exact: true });
  await pet.click();
  await expect(page.locator(".conversation-pet")).toHaveAttribute(
    "data-state",
    "react",
  );
  await expectPetBounds(page);

  for (const [width, height] of [
    [320, 740],
    [390, 844],
    [768, 1024],
    [1366, 900],
  ]) {
    await page.setViewportSize({ width: width!, height: height! });
    await expectPetBounds(page);
    const box = await pet.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(width! + 100, height! + 100, { steps: 8 });
    await page.mouse.up();
    await expectPetBounds(page);
    const moved = await pet.boundingBox();
    await page.mouse.move(
      moved!.x + moved!.width / 2,
      moved!.y + moved!.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(-100, -100, { steps: 8 });
    await page.mouse.up();
    await expectPetBounds(page);
    await expect(page.locator(".conversation-pet")).not.toHaveAttribute(
      "data-state",
      "react",
    );
  }

  await page.setViewportSize({ width: 390, height: 844 });
  const input = page.getByLabel("聊天消息", { exact: true });
  await input.fill("宠物不会挡住这里的输入、图片或发送按钮。");
  await expect(input).toBeFocused();
  await expectPetBounds(page);
  await expect(
    page.getByRole("button", { name: "发送消息", exact: true }),
  ).toBeEnabled();
  await input.evaluate((element) => (element as HTMLTextAreaElement).blur());
  await expectPetBounds(page);
  await page.getByRole("button", { name: "打开表情包", exact: true }).click();
  await expect(page.getByLabel("表情面板", { exact: true })).toBeVisible();
  await expect(pet).toBeHidden();
  await page.getByRole("button", { name: "收起表情面板", exact: true }).click();
  await expect(input).toHaveValue("宠物不会挡住这里的输入、图片或发送按钮。");
  await page.getByRole("button", { name: "更多对话操作", exact: true }).click();
  await page.getByRole("button", { name: "查看聊天记录", exact: true }).click();
  const history = page.getByRole("dialog", { name: "聊天记录", exact: true });
  await expect(history).toBeVisible();
  await expect(pet).toBeHidden();
  await history
    .getByRole("button", { name: "关闭聊天记录", exact: true })
    .click();
  await expectPetBounds(page);

  await page.setViewportSize({ width: 390, height: 400 });
  const messageHeight = await page
    .locator(".conversation-message-area")
    .evaluate((element) => element.clientHeight);
  if (messageHeight < 160) await expect(pet).toBeHidden();
  else await expectPetBounds(page);
  await page.setViewportSize({ width: 390, height: 300 });
  await expect(pet).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectPetBounds(page);
  await page.getByRole("link", { name: "返回聊天列表", exact: true }).click();
  await expect(page.locator(".conversation-pet")).toHaveCount(0);
});

test("减少动态时宠物静止且仍可互动，手机平板和网页布局留图", async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await seedConversations(page);
  await setPetEnabled(page, true);
  const stage = page.locator(".conversation-pet");
  await expect(stage).toHaveAttribute("data-paused", "true");
  await expectPetBounds(page);
  const pet = page.getByRole("button", { name: petName, exact: true });
  await pet.focus();
  await page.keyboard.press("Enter");
  await expect(stage).toHaveAttribute("data-state", "react");
  await pet.evaluate((element) => (element as HTMLButtonElement).blur());
  await expect(stage).not.toHaveAttribute("data-state", "react");
  for (const [width, height] of [
    [390, 844],
    [768, 1024],
    [1366, 900],
  ]) {
    await page.setViewportSize({ width: width!, height: height! });
    await expectPetBounds(page);
    await expect
      .poll(async () =>
        pet.evaluate((element) => {
          const petBounds = element.getBoundingClientRect();
          const messageBounds = element
            .closest(".conversation-message-area")!
            .getBoundingClientRect();
          const right = messageBounds.right - petBounds.right;
          const bottom = messageBounds.bottom - petBounds.bottom;
          return right >= 8 && right <= 20 && Math.abs(bottom - 8) <= 1;
        }),
      )
      .toBe(true);
    await page.screenshot({
      path: `artifacts/chat-pet/conversation-${width}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#message-pet-message-5").scrollIntoViewIfNeeded();
  await expectPetBounds(page);
  await page.screenshot({
    path: "artifacts/chat-pet/conversation-long-message-390.png",
    fullPage: true,
  });
});

test("全部人物保持极简点击和拖动，输入不切换动作图集", async ({ page }) => {
  test.setTimeout(120000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  const motionRequests: string[] = [];
  page.on("request", (request) => {
    if (
      request.resourceType() === "image" &&
      /-(interactions(?:-v2)?|gestures)\.png(?:\?|$)/.test(request.url())
    )
      motionRequests.push(request.url());
  });
  await seedConversations(page);
  await setPetEnabled(page, true);
  const stage = page.locator(".conversation-pet");
  const pet = page.getByRole("button", { name: petName, exact: true });
  const input = page.getByLabel("聊天消息", { exact: true });
  for (const selected of CONVERSATION_PETS.filter((pet) =>
    pet.id.startsWith("character-"),
  )) {
    await selectPet(page, selected.id);
    await input.fill("今天想和" + selected.name + "分享一件事。");
    await expect(input).toBeFocused();
    await expect(stage).toHaveAttribute("data-state", "sit");
    await expect(stage.locator("img")).toHaveCount(1);
    await expect(stage.locator('[data-atlas="base"]')).toBeVisible();
    await expectPetBounds(page);
    await input.fill("");
    await input.evaluate((element) => (element as HTMLTextAreaElement).blur());
    await pet.dblclick({ delay: 100 });
    await expect(stage).toHaveAttribute("data-state", "react");
    await expect(stage.locator(".pet-reaction")).toHaveText("♥");
    await expect(stage).toHaveAttribute("data-state", "sit");
    await expect(stage.locator("img")).toHaveCount(1);
  }
  const box = (await pet.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  try {
    await expect(stage).toHaveAttribute("data-state", "drag");
    await page.waitForTimeout(650);
    await expect(stage).toHaveAttribute("data-state", "drag");
    await page.mouse.move(box.x - 24, box.y - 20, { steps: 6 });
  } finally {
    await page.mouse.up();
  }
  await expect(stage).toHaveAttribute("data-state", "sit");
  await expectPetBounds(page);
  expect(motionRequests).toEqual([]);
});

test("人物宠物在输入和回复时保持极简，发送内容不附加宠物信息", async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await seedConversations(page);
  await setPetEnabled(page, true);
  await selectPet(page, "character-dusk-star");
  await page.evaluate(async () => {
    const path = "/src/core/security/credentials.ts";
    const { credentials } = await import(/* @vite-ignore */ path);
    await credentials.set("pet-test-key", "sk-local-pet-test-not-real");
  });

  const prompts: { messages: { role: string; content: string }[] }[] = [];
  const reply = "你已经很努力了，慢慢走也算在前进。";
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("https://example.test/**", async (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    prompts.push(route.request().postDataJSON());
    await gate;
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      headers,
      body: `data: ${JSON.stringify({ choices: [{ delta: { content: reply }, finish_reason: null }] })}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`,
    });
  });

  const stage = page.locator(".conversation-pet");
  const input = page.getByLabel("聊天消息", { exact: true });
  const text = "今天想听一句鼓励的话。";
  try {
    await expect(stage).toHaveAttribute("data-paused", "true");
    await input.fill(text);
    await expect(stage).toHaveAttribute("data-state", "sit");
    await expectPetBounds(page);
    await input.evaluate((element) => (element as HTMLTextAreaElement).blur());
    await expect(stage).toHaveAttribute("data-paused", "true");
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    await expect.poll(() => prompts.length, { timeout: 15_000 }).toBe(1);
    await expect(page.locator(".conversation-typing")).toBeVisible();
    await expect(stage).toHaveAttribute("data-state", "sit");
    await expect(stage).toHaveAttribute("data-paused", "true");
    // The message queue keeps the composer available during a reply.
    await expect(input).toBeEnabled();
    expect(prompts[0]!.messages.at(-1)).toEqual({
      role: "user",
      content: text,
    });
    expect(JSON.stringify(prompts[0]!.messages)).not.toMatch(
      /Pusheen|WindowPet|会话宠物|chatPetEnabled/i,
    );

    release();
    await expect(stage).toHaveAttribute("data-state", "sit");
    await expect(page.locator(".message-assistant").last()).toContainText(
      reply,
    );
    await expect(page.locator(".conversation-typing")).toHaveCount(0);
    await expect(input).toBeEnabled();
    await expect(stage).toHaveAttribute("data-paused", "true");
    await expectPetBounds(page);
    await input.fill("我会继续加油。");
    await expect(input).toHaveValue("我会继续加油。");
    expect(prompts).toHaveLength(1);
  } finally {
    release();
  }
});

test("320px深色下只播放基础四帧走路，点击后人物大小保持一致", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 320, height: 844 });
  await seedConversations(page);
  await page.evaluate(async () => {
    const path = "/src/stores/workspace.ts";
    const { useWorkspaceStore } = await import(/* @vite-ignore */ path);
    await useWorkspaceStore().setSettings({ theme: "dark" });
  });
  await setPetEnabled(page, true);
  await selectPet(page, "character-dusk-star");
  const stage = page.locator(".conversation-pet");
  const pet = page.getByRole("button", { name: petName, exact: true });
  const originalSize = (await pet.boundingBox())!.height;
  const atlas = stage.locator('[data-atlas="base"]');
  await expect(stage.locator("img")).toHaveCount(1);
  await expect(stage).toHaveAttribute("data-state", "walk", { timeout: 12000 });
  const frames = await atlas.evaluate((image) => {
    const animation = image.getAnimations()[0]!;
    const effect = animation.effect as KeyframeEffect;
    const duration = Number(effect.getTiming().duration);
    animation.pause();
    const positions = [0.02, 0.27, 0.52, 0.77].map((time) => {
      animation.currentTime = time * duration;
      return (
        Number.parseFloat(getComputedStyle(image).left) /
        image.parentElement!.clientWidth
      );
    });
    animation.play();
    return { duration, positions };
  });
  expect(frames.duration).toBe(500);
  expect(frames.positions).toHaveLength(4);
  frames.positions.forEach((position, index) =>
    expect(position).toBeCloseTo(-index, 3),
  );
  await expectPetBounds(page);
  expect((await pet.boundingBox())!.height).toBe(originalSize);
  await page.screenshot({
    path: "artifacts/chat-pet/minimal-walk-dark-320.png",
    animations: "disabled",
  });
  await pet.click();
  await expect(stage).toHaveAttribute("data-state", "react");
  await expect(stage.locator(".pet-reaction")).toHaveText("♥");
  await expect(stage.locator("img")).toHaveCount(1);
  expect((await pet.boundingBox())!.height).toBe(originalSize);
  await expectPetBounds(page);
  await page.screenshot({
    path: "artifacts/chat-pet/minimal-react-dark-320.png",
    animations: "disabled",
  });
});

test("宠物覆盖气泡不预留空白，拖动和显隐不改变消息布局或历史位置", async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await seedConversations(page);
  const scroll = page.locator(".messages-scroll");
  const bubble = page.locator("#message-pet-message-7 .message-content").last();
  await expect(bubble).toBeVisible();
  const settle = () =>
    page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
  const layout = () =>
    scroll.evaluate((element) => {
      const scroll = element as HTMLElement;
      const bounds = scroll.getBoundingClientRect();
      const bubbles = document.querySelectorAll(
        "#message-pet-message-7 .message-content",
      );
      const last = bubbles[bubbles.length - 1]!.getBoundingClientRect();
      return {
        paddingBottom: getComputedStyle(scroll).paddingBottom,
        scrollHeight: scroll.scrollHeight,
        clientHeight: scroll.clientHeight,
        scrollTop: Math.round(scroll.scrollTop),
        bubbleBottomGap: Math.round(bounds.bottom - last.bottom),
        bubbleTop: Math.round(last.top),
        composerTop: Math.round(
          document.querySelector(".composer-area")!.getBoundingClientRect().top,
        ),
        headerBottom: Math.round(
          document
            .querySelector(".conversation-header")!
            .getBoundingClientRect().bottom,
        ),
      };
    });
  await scroll.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await settle();
  const withoutPet = await layout();
  await setPetEnabled(page, true);
  await settle();
  expect(await layout()).toEqual(withoutPet);
  await page.screenshot({
    path: "artifacts/chat-pet/conversation-390.png",
    fullPage: true,
  });

  const pet = page.getByRole("button", { name: petName, exact: true });
  const petBox = (await pet.boundingBox())!;
  const bubbleBox = (await bubble.boundingBox())!;
  await page.mouse.move(
    petBox.x + petBox.width / 2,
    petBox.y + petBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    bubbleBox.x + bubbleBox.width / 2,
    bubbleBox.y + bubbleBox.height / 2,
    { steps: 8 },
  );
  await page.mouse.up();
  await settle();
  expect(await layout()).toEqual(withoutPet);
  const movedPet = (await pet.boundingBox())!;
  expect(movedPet.x).toBeLessThan(bubbleBox.x + bubbleBox.width);
  expect(movedPet.x + movedPet.width).toBeGreaterThan(bubbleBox.x);
  expect(movedPet.y).toBeLessThan(bubbleBox.y + bubbleBox.height);
  expect(movedPet.y + movedPet.height).toBeGreaterThan(bubbleBox.y);
  await page.screenshot({
    path: "artifacts/chat-pet/conversation-overlay-390.png",
    fullPage: true,
  });

  await scroll.evaluate((element) => {
    element.scrollTop = 80;
  });
  await settle();
  const history = await layout();
  expect(
    history.scrollHeight - history.scrollTop - history.clientHeight,
  ).toBeGreaterThan(100);
  const input = page.getByLabel("聊天消息", { exact: true });
  await input.focus();
  await expectPetBounds(page);
  await settle();
  expect(await layout()).toEqual(history);
  await input.evaluate((element) => (element as HTMLTextAreaElement).blur());
  await expect(pet).toBeVisible();
  await settle();
  expect(await layout()).toEqual(history);
});
