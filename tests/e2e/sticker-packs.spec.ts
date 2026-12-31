import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { mockWorkspaceAccount } from "./workspace-account";

test.setTimeout(180_000);
async function openChat(page: Page) {
  await mockWorkspaceAccount(page);
  await page.goto("/chats", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".profile-entry h1")).toBeVisible({
    timeout: 60_000,
  });
  await page.evaluate(async () => {
    const path = "/src/data/repositories/index.ts";
    const { repository } = await import(/* @vite-ignore */ path);
    const now = Date.now();
    await repository.savePersona({
      id: "pack-persona",
      name: "表情伙伴",
      avatar: "星",
      description: "",
      systemPrompt: "简洁回复",
      connectionId: "",
      model: "",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: false,
      createdAt: now,
      updatedAt: now,
    });
    await repository.createConversation({
      id: "pack-chat",
      kind: "private",
      title: "表情伙伴",
      personaId: "pack-persona",
      createdAt: now,
      lastMessageAt: now,
    });
    window.dispatchEvent(new Event("stellatalk:changed"));
  });
  await page.locator('a[href="/chats/pack-chat"]').last().click();
  await expect(page).toHaveURL(/\/chats\/pack-chat$/, { timeout: 60_000 });
  await expect(
    page.getByRole("button", { name: "打开表情包", exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "打开表情包", exact: true }).click();
  await page.getByRole("button", { name: "表情包库", exact: true }).click();
}

test("69基础表情整套下载、手机桌面布局、离线使用与按包删除保留聊天附件", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const manifest = JSON.parse(
    await readFile("public/media-packs/sticker-packs/manifest.json", "utf8"),
  );
  const files = new Map<string, { bytes: Buffer; type: string }>();
  for (const item of manifest.packs[0].items)
    files.set(item.url, {
      bytes: await readFile(resolve("public", item.url.slice(1))),
      type: item.mimeType,
    });
  let offline = false;
  await page.route("**/media-packs/sticker-packs/**", async (route) => {
    const headers = { "access-control-allow-origin": "*" };
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/manifest.json"))
      return offline
        ? route.fulfill({ status: 503, headers, json: {} })
        : route.fulfill({ headers, json: manifest });
    const file = files.get(path);
    return file
      ? route.fulfill({ headers, contentType: file.type, body: file.bytes })
      : route.fulfill({ status: 404, headers });
  });
  await openChat(page);
  const library = page.getByRole("region", { name: "表情包库", exact: true });
  await expect(
    library.getByText("69 个 · 1.5 MB", { exact: true }),
  ).toBeVisible();
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page
        .locator(".sticker-panel")
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
    await page.screenshot({
      path: `artifacts/sticker-packs/catalog-${width}.png`,
      animations: "disabled",
    });
  }
  await page.setViewportSize({ width: 320, height: 844 });
  await library
    .getByRole("button", { name: "下载表情包 日常基础表情", exact: true })
    .click();
  await expect(library.getByText("已下载 · 1 套", { exact: true })).toBeVisible(
    { timeout: 60_000 },
  );
  await expect(
    library.getByText("69 个表情 · 已存本机", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "我的表情", exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "按表情包筛选我的表情" }),
  ).toHaveCount(0);
  await expect(page.locator(".my-stickers .sticker-tile")).toHaveCount(69);
  await expect(
    page.getByRole("button", { name: "移除表情 基础表情01", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "添加表情 基础表情01", exact: true })
    .click();
  await expect(page.getByLabel("待发送附件")).toBeVisible();
  await page.screenshot({
    path: "artifacts/sticker-packs/installed-320.png",
    animations: "disabled",
  });
  // Persist exactly the chosen composer attachment, without invoking a real model.
  const savedId = await page.evaluate(async () => {
    const path = "/src/data/repositories/index.ts";
    const { repository } = await import(/* @vite-ignore */ path);
    const sticker = (await repository.stickers()).find(
      (item: { packItemId?: string }) => item.packItemId === "basic-01",
    )!;
    const media = (await repository.getMedia(sticker.mediaId))!;
    await repository.saveMessage({
      id: "pack-history",
      conversationId: "pack-chat",
      senderType: "user",
      content: "已发送表情",
      status: "sent",
      createdAt: Date.now(),
      attachments: [
        {
          id: media.id,
          kind: "sticker",
          name: sticker.name,
          size: media.size,
          mimeType: media.mimeType,
          width: media.width,
          height: media.height,
        },
      ],
    });
    return media.id;
  });
  await page
    .getByRole("button", { name: "移除表情 基础表情02", exact: true })
    .click();
  await expect(page.locator(".my-stickers .sticker-tile")).toHaveCount(68);
  await page.getByRole("button", { name: "表情包库", exact: true }).click();
  await expect(
    library.getByText("本机保留 68 / 69 个表情", { exact: true }),
  ).toBeVisible();
  await expect(
    library.getByRole("button", {
      name: "下载表情包 日常基础表情",
      exact: true,
    }),
  ).toContainText("补全");
  await library
    .getByRole("button", { name: "下载表情包 日常基础表情", exact: true })
    .click();
  await expect(
    library.getByText("69 个表情 · 已存本机", { exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "我的表情", exact: true }).click();
  offline = true;
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".my-stickers .sticker-tile")).toHaveCount(69);
  await page.getByRole("button", { name: "表情包库", exact: true }).click();
  await expect(
    library.getByText("69 个表情 · 已存本机", { exact: true }),
  ).toBeVisible();
  await expect(library.getByRole("status")).toContainText("暂时无法读取");
  await library
    .getByRole("button", { name: "删除表情包 日常基础表情", exact: true })
    .click();
  await expect(
    library.getByRole("button", { name: "取消删除表情包", exact: true }),
  ).toBeVisible();
  await library
    .getByRole("button", { name: "确认删除 日常基础表情", exact: true })
    .click();
  await expect(library.locator(".installed-pack")).toHaveCount(0);
  await page.getByRole("button", { name: "收起表情面板", exact: true }).click();
  await expect(page.locator("#message-pack-history img").first()).toBeVisible();
  expect(
    await page.evaluate(async (id) => {
      const path = "/src/data/db/index.ts";
      const { db } = await import(/* @vite-ignore */ path);
      return {
        stickers: await db.stickers.count(),
        media: await db.media.count(),
        kept: !!(await db.media.get(id)),
      };
    }, savedId),
  ).toEqual({ stickers: 0, media: 1, kept: true });
  await page.screenshot({
    path: "artifacts/sticker-packs/history-after-remove-320.png",
    animations: "disabled",
  });
});

test("取消下载不产生半套记录，失败更新保留已下载版本", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const document = JSON.parse(
    await readFile("public/media-packs/sticker-packs/manifest.json", "utf8"),
  );
  const pack = {
    ...document.packs[0],
    items: document.packs[0].items.slice(0, 2),
    itemCount: 2,
  };
  pack.byteSize = pack.items.reduce(
    (sum: number, item: { byteSize: number }) => sum + item.byteSize,
    0,
  );
  const data = new Map<string, Buffer>();
  for (const item of pack.items)
    data.set(item.url, await readFile(resolve("public", item.url.slice(1))));
  let pause = true,
    corrupt = false,
    release: (() => void) | undefined;
  await page.route("**/media-packs/sticker-packs/**", async (route) => {
    const path = new URL(route.request().url()).pathname,
      headers = { "access-control-allow-origin": "*" };
    if (path.endsWith("/manifest.json"))
      return route.fulfill({ headers, json: { version: 1, packs: [pack] } });
    if (pause && path === pack.items[1].url)
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    await route
      .fulfill({
        headers,
        contentType: "image/webp",
        body: corrupt ? Buffer.from("bad") : data.get(path)!,
      })
      .catch(() => {});
  });
  await openChat(page);
  const library = page.getByRole("region", { name: "表情包库", exact: true });
  await library
    .getByRole("button", { name: "下载表情包 日常基础表情", exact: true })
    .click();
  await expect(
    library.getByText("正在下载 1 / 2", { exact: false }),
  ).toBeVisible();
  await library
    .getByRole("button", { name: "取消下载表情包", exact: true })
    .click();
  release?.();
  pause = false;
  await expect(library.getByRole("status")).toContainText("已取消下载");
  await expect(library.locator(".installed-pack")).toHaveCount(0);
  await library
    .getByRole("button", { name: "下载表情包 日常基础表情", exact: true })
    .click();
  await expect(
    library.getByText("2 个表情 · 已存本机", { exact: true }),
  ).toBeVisible();
  pack.revision = 2;
  corrupt = true;
  await library
    .getByRole("button", { name: "刷新表情包库", exact: true })
    .click();
  await expect(
    library.getByRole("button", {
      name: "下载表情包 日常基础表情",
      exact: true,
    }),
  ).toBeEnabled();
  await library
    .getByRole("button", { name: "下载表情包 日常基础表情", exact: true })
    .click();
  await expect(library.getByRole("status")).toContainText("不一致");
  await expect(
    library.getByText("2 个表情 · 已存本机", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(async () => {
      const path = "/src/core/media/sticker-packs.ts";
      const { installedStickerPacks } = await import(/* @vite-ignore */ path);
      return (await installedStickerPacks())[0].revision;
    }),
  ).toBe(1);
});
