import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test("动态伙伴页图片和表情默认跟随私聊宠物，并随宠物切换", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspaceAccount(page);
  await page.route("**/media-packs/manifest.json", (route) =>
    route.fulfill({
      json: {
        version: 1,
        packs: [
          { id: "character-neon-chime", name: "霓音" },
          { id: "character-snowbell", name: "雪铃" },
        ].map((pack) => ({
          ...pack,
          items: ["image", "sticker"].map((kind) => ({
            id: `${kind}-one`,
            kind,
            name: `${pack.name}${kind === "image" ? "照片" : "表情"}`,
            category: "日常",
            tags: ["日常"],
            url: `/media-packs/${pack.id}/${kind === "image" ? "images" : "stickers"}/one.png`,
          })),
        })),
      },
    }),
  );
  await page.route("**/media-packs/**/*.png", (route) =>
    route.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    }),
  );
  await page.goto("/chats");
  await expect(
    page.getByRole("searchbox", { name: "搜索对话", exact: true }),
  ).toBeVisible({ timeout: 20_000 });
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts";
    const storePath = "/src/stores/workspace.ts";
    const { db } = (await import(
      /* @vite-ignore */ dbPath
    )) as typeof import("../../src/data/db");
    const { useWorkspaceStore } = (await import(
      /* @vite-ignore */ storePath
    )) as typeof import("../../src/stores/workspace");
    const now = Date.now();
    await db.personas.put({
      id: "follow-persona",
      name: "跟随伙伴",
      avatar: "蓝",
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
    await db.conversations.put({
      id: "follow-chat",
      kind: "private",
      title: "跟随伙伴",
      personaId: "follow-persona",
      chatPetId: "character-neon-chime",
      createdAt: now,
      lastMessageAt: now,
    });
    await useWorkspaceStore().refresh();
  });
  await page.goto("/personas/follow-persona");
  const setPet = async (id: "character-neon-chime" | "character-snowbell") =>
    page.evaluate(async (id) => {
      const dbPath = "/src/data/db/index.ts";
      const storePath = "/src/stores/workspace.ts";
      const { db } = (await import(
        /* @vite-ignore */ dbPath
      )) as typeof import("../../src/data/db");
      const { useWorkspaceStore } = (await import(
        /* @vite-ignore */ storePath
      )) as typeof import("../../src/stores/workspace");
      await db.conversations.update("follow-chat", { chatPetId: id });
      await useWorkspaceStore().refresh();
    }, id);
  for (const kind of ["image", "sticker"] as const) {
    await setPet("character-neon-chime");
    const label = kind === "image" ? "图片库" : "表情包";
    await page
      .getByRole("button", { name: `管理跟随伙伴的${label}`, exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: `跟随伙伴的${label}`,
      exact: true,
    });
    await expect(
      dialog.getByRole("button", { name: "选择素材角色", exact: true }),
    ).toContainText("跟随会话宠物 · 霓音");
    await expect(dialog.locator(".persona-media-name")).toHaveText(
      `霓音${kind === "image" ? "照片" : "表情"}`,
    );
    await setPet("character-snowbell");
    await expect(
      dialog.getByRole("button", { name: "选择素材角色", exact: true }),
    ).toContainText("跟随会话宠物 · 雪铃");
    await expect(dialog.locator(".persona-media-name")).toHaveText(
      `雪铃${kind === "image" ? "照片" : "表情"}`,
    );
    await dialog.getByRole("button", { name: "关闭弹窗", exact: true }).click();
  }
});

test("素材库只下载可见图片，重开与重新进入页面复用本机缓存，手动刷新获取最新素材", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspaceAccount(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let catalogs = 0;
  let downloads = 0;
  const manifest = {
    version: 1,
    packs: [
      {
        id: "character-neon-chime",
        name: "霓音",
        items: Array.from({ length: 40 }, (_, index) => ({
          id: `cache-${index}`,
          kind: "image",
          name: `日常图片${index + 1}`,
          category: "日常",
          tags: ["日常"],
          url: `/media-packs/character-neon-chime/images/cache-${index}.png`,
        })),
      },
    ],
  };
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  await page.route("**/media-packs/**", async (route) => {
    if (route.request().url().endsWith("/manifest.json")) {
      catalogs++;
      await route.fulfill({ json: manifest });
    } else {
      downloads++;
      await route.fulfill({ contentType: "image/png", body: png });
    }
  });
  await page.goto("/chats");
  await expect(
    page.getByRole("searchbox", { name: "搜索对话", exact: true }),
  ).toBeVisible({ timeout: 20_000 });
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts";
    const storePath = "/src/stores/workspace.ts";
    const { db } = (await import(
      /* @vite-ignore */ dbPath
    )) as typeof import("../../src/data/db");
    const { useWorkspaceStore } = (await import(
      /* @vite-ignore */ storePath
    )) as typeof import("../../src/stores/workspace");
    const now = Date.now();
    await db.personas.put({
      id: "cache-persona",
      name: "缓存伙伴",
      avatar: "蓝",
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
    await db.conversations.put({
      id: "cache-chat",
      kind: "private",
      title: "缓存伙伴",
      personaId: "cache-persona",
      chatPetEnabled: true,
      chatPetId: "character-neon-chime",
      createdAt: now,
      lastMessageAt: now,
    });
    await useWorkspaceStore().refresh();
  });
  await page.goto("/chats/cache-chat/info");
  const entry = page.getByRole("button", {
    name: "管理缓存伙伴的图片库",
    exact: true,
  });
  await expect(entry).toBeVisible();
  expect(catalogs).toBe(0);
  expect(downloads).toBe(0);
  const open = async () => {
    await entry.click();
    const dialog = page.getByRole("dialog", {
      name: "缓存伙伴的图片库",
      exact: true,
    });
    await expect(dialog.locator(".persona-media-tile")).toHaveCount(40);
    await expect(
      dialog.locator(".persona-media-tile img").first(),
    ).toHaveAttribute("data-cache-state", "ready");
    await expect(dialog.locator('[data-cache-state="loading"]')).toHaveCount(0);
    return dialog;
  };
  let dialog = await open();
  expect(catalogs).toBe(1);
  expect(downloads).toBeGreaterThan(0);
  expect(downloads).toBeLessThan(40);
  await expect(
    dialog.locator(".persona-media-tile img").last(),
  ).toHaveAttribute("data-cache-state", "idle");
  const initialDownloads = downloads;
  await dialog.getByRole("button", { name: "关闭弹窗", exact: true }).click();
  dialog = await open();
  expect(catalogs).toBe(1);
  expect(downloads).toBe(initialDownloads);
  await page.reload();
  await expect(entry).toBeVisible();
  dialog = await open();
  expect(catalogs).toBe(1);
  expect(downloads).toBe(initialDownloads);
  const shared = await page.evaluate(async () => {
    const path = "/src/core/media/builtin-packs.ts";
    const {
      loadBuiltinMediaManifest,
      materializePersonaMedia,
      builtinMediaUrl,
    } = (await import(
      /* @vite-ignore */ path
    )) as typeof import("../../src/core/media/builtin-packs");
    const data = await loadBuiltinMediaManifest();
    const pack = data.packs[0]!;
    const first = pack.items[0]!;
    const result = await materializePersonaMedia({
      ...first,
      createdAt: 0,
      id: `builtin:${pack.id}:${first.id}`,
      builtinPackId: pack.id,
      url: builtinMediaUrl(first.url),
    });
    return result.url;
  });
  expect(shared).toMatch(/^data:image\/png;base64,/);
  expect(downloads).toBe(initialDownloads);
  await dialog
    .getByRole("button", { name: "刷新内置素材", exact: true })
    .click();
  await expect.poll(() => catalogs).toBe(2);
  await expect.poll(() => downloads).toBeGreaterThan(initialDownloads);
  await expect(dialog.locator('[data-cache-state="loading"]')).toHaveCount(0);
  await expect(
    dialog.locator(".persona-media-tile img").first(),
  ).toHaveAttribute("data-cache-state", "ready");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
  await mkdir("artifacts/media-library", { recursive: true });
  await page.screenshot({
    path: "artifacts/media-library/cached-390.png",
    fullPage: true,
  });
});
