import { mkdir } from "node:fs/promises";
import { expect, test, type Locator } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

async function showRoles(dialog: Locator) {
  const toggle = dialog.getByRole("button", {
    name: "选择素材角色",
    exact: true,
  });
  if ((await toggle.getAttribute("aria-expanded")) === "false")
    await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

async function chooseRole(dialog: Locator, role: Locator) {
  await showRoles(dialog);
  await role.click();
}

for (const width of [320, 390, 1280]) {
  test(`${width}px: 默认跟随宠物，未启用宠物时可独立分类上传图片和GIF`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await mkdir("artifacts/media-library", { recursive: true });
    await mockWorkspaceAccount(page);
    await page.setViewportSize({ width, height: 900 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/media-packs/manifest.json", (route) =>
      route.fulfill({ json: { version: 1, packs: [] } }),
    );
    await page.goto("/chats");
    await expect(
      page.getByRole("searchbox", { name: "搜索对话", exact: true }),
    ).toBeVisible();
    const photo = await page.evaluate(async () => {
      const dbPath = "/src/data/db/index.ts";
      const storePath = "/src/stores/workspace.ts";
      const { db } = (await import(
        /* @vite-ignore */ dbPath
      )) as typeof import("../../src/data/db");
      const { useWorkspaceStore } = (await import(
        /* @vite-ignore */ storePath
      )) as typeof import("../../src/stores/workspace");
      const canvas = document.createElement("canvas");
      canvas.width = 240;
      canvas.height = 160;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#f5dfe9";
      context.fillRect(0, 0, 240, 160);
      context.fillStyle = "#8f526c";
      context.font = "24px sans-serif";
      context.fillText("绯英 · 日常", 35, 85);
      const url = canvas.toDataURL("image/png");
      const gif =
        "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
      const now = Date.now();
      await db.personas.put({
        id: "role-persona",
        name: "角色伙伴",
        avatar: "绯",
        description: "",
        systemPrompt: "",
        connectionId: "",
        model: "",
        temperature: 0.7,
        maxOutputTokens: 1024,
        memoryEnabled: true,
        createdAt: now,
        updatedAt: now,
        mediaLibrary: [
          {
            id: "common-image",
            kind: "image",
            name: "通用日常照片",
            url,
            createdAt: now,
          },
          {
            id: "other-image",
            kind: "image",
            name: "小白的照片",
            characterId: "custom:小白",
            url,
            createdAt: now,
          },
          {
            id: "pending-image",
            kind: "image",
            name: "旧图待分类",
            url,
            createdAt: now,
          },
          {
            id: "common-sticker",
            kind: "sticker",
            name: "通用晚安",
            url: gif,
            createdAt: now,
          },
          {
            id: "other-sticker",
            kind: "sticker",
            name: "小白的表情",
            characterId: "custom:小白",
            url: gif,
            createdAt: now,
          },
        ],
      });
      await db.conversations.put({
        id: "role-chat",
        kind: "private",
        title: "角色伙伴",
        personaId: "role-persona",
        chatPetEnabled: false,
        createdAt: now,
        lastMessageAt: now,
      });
      await useWorkspaceStore().refresh();
      return url.split(",")[1]!;
    });
    await page.goto("/chats/role-chat/info");
    const openLibrary = async (kind: "image" | "sticker") => {
      const name = kind === "image" ? "图片库" : "表情包";
      await page
        .getByRole("button", { name: `管理角色伙伴的${name}`, exact: true })
        .click();
      const dialog = page.getByRole("dialog", {
        name: `角色伙伴的${name}`,
        exact: true,
      });
      await expect(dialog).toBeVisible();
      return dialog;
    };
    let dialog = await openLibrary("image");
    await expect(
      dialog.getByRole("button", { name: "选择素材角色", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
    await showRoles(dialog);
    await expect(dialog.locator(".persona-pack-auto")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(dialog.locator(".persona-media-tile")).toHaveCount(2);
    await expect(
      dialog.getByLabel("图片库第2项名称", { exact: true }),
    ).toHaveCount(0);
    await dialog.locator(".persona-media-create summary").click();
    await dialog.getByLabel("自定义角色名称", { exact: true }).fill("绯英");
    await dialog
      .getByRole("button", { name: "添加并选用", exact: true })
      .click();
    await expect(dialog.locator(".persona-media-tile")).toHaveCount(0);
    await chooseRole(dialog, dialog.locator(".persona-pack-none"));
    await dialog
      .locator(".persona-media-tile")
      .nth(1)
      .locator("summary")
      .click();
    await dialog
      .getByLabel("图片库第3项所属角色", { exact: true })
      .selectOption("custom:绯英");
    await expect(dialog.locator(".persona-media-tile")).toHaveCount(1);
    await chooseRole(
      dialog,
      dialog.locator('[data-character-id="custom:绯英"]'),
    );
    await expect(dialog.locator(".persona-media-tile")).toHaveCount(1);
    await dialog.getByLabel("图片库文件", { exact: true }).setInputFiles({
      name: "新图片.png",
      mimeType: "image/png",
      buffer: Buffer.from(photo, "base64"),
    });
    await expect(dialog.locator(".persona-media-tile")).toHaveCount(2);
    await dialog.getByLabel("搜索素材", { exact: true }).fill("旧图待分类");
    await dialog.locator(".persona-media-bulk summary").click();
    await dialog
      .getByLabel("批量素材所属角色", { exact: true })
      .selectOption("custom:小白");
    await dialog.getByRole("button", { name: "移动", exact: true }).click();
    await expect(dialog.locator(".persona-media-tile")).toHaveCount(0);
    await chooseRole(
      dialog,
      dialog.locator('[data-character-id="custom:小白"]'),
    );
    await expect(dialog.locator(".persona-media-tile")).toHaveCount(2);
    await dialog.locator(".persona-media-bulk summary").click();
    await dialog.getByLabel("搜索素材", { exact: true }).fill("旧图待分类");
    await dialog
      .getByLabel("批量素材所属角色", { exact: true })
      .selectOption("custom:绯英");
    await dialog.getByRole("button", { name: "移动", exact: true }).click();
    await expect(dialog.locator(".persona-media-tile")).toHaveCount(0);
    await chooseRole(
      dialog,
      dialog.locator('[data-character-id="custom:绯英"]'),
    );
    await expect(dialog.locator(".persona-media-tile")).toHaveCount(2);
    await dialog.getByRole("button", { name: "保存素材", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    dialog = await openLibrary("sticker");
    await expect(
      dialog.getByRole("button", { name: "选择素材角色", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
    await showRoles(dialog);
    await expect(dialog.locator(".persona-pack-auto")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await chooseRole(
      dialog,
      dialog.locator(".persona-pack-custom").filter({ hasText: "绯英" }),
    );
    const gif = Buffer.from(
      "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
      "base64",
    );
    await dialog.getByLabel("表情包文件", { exact: true }).setInputFiles([
      { name: "开心.gif", mimeType: "image/gif", buffer: gif },
      { name: "晚安.gif", mimeType: "image/gif", buffer: gif },
    ]);
    await expect(dialog.locator(".persona-media-tile")).toHaveCount(2);
    await expect(
      dialog.locator(".persona-media-tile img").first(),
    ).toHaveAttribute("src", /^data:image\/gif;base64,/);
    await page.screenshot({
      path: `artifacts/media-library/sticker-${width}.png`,
    });
    await dialog.getByRole("button", { name: "保存素材", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await page.reload();

    const saved = await page.evaluate(async () => {
      const dbPath = "/src/data/db/index.ts";
      const mediaPath = "/src/core/media/builtin-packs.ts";
      const { db } = (await import(
        /* @vite-ignore */ dbPath
      )) as typeof import("../../src/data/db");
      const { availablePersonaMedia } = (await import(
        /* @vite-ignore */ mediaPath
      )) as typeof import("../../src/core/media/builtin-packs");
      const persona = (await db.personas.get("role-persona"))!;
      const conversation = (await db.conversations.get("role-chat"))!;
      const available = await availablePersonaMedia(
        persona,
        undefined,
        conversation,
      );
      return {
        choices: persona.mediaPackIds,
        pet: conversation.chatPetEnabled,
        library: persona.mediaLibrary!.map(
          ({ id, name, characterId, url }) => ({
            id,
            name,
            characterId,
            gif: url.startsWith("data:image/gif;"),
          }),
        ),
        available: available.map(({ id, name }) => ({ id, name })),
      };
    });
    expect(saved.choices).toEqual({
      image: "custom:绯英",
      sticker: "custom:绯英",
    });
    expect(saved.pet).toBe(false);
    expect(saved.library).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "common-image", characterId: undefined }),
        expect.objectContaining({
          id: "other-image",
          characterId: "custom:小白",
        }),
        expect.objectContaining({
          id: "pending-image",
          characterId: "custom:绯英",
        }),
        expect.objectContaining({
          name: "开心",
          characterId: "custom:绯英",
          gif: true,
        }),
        expect.objectContaining({
          name: "晚安",
          characterId: "custom:绯英",
          gif: true,
        }),
      ]),
    );
    expect(saved.available).toHaveLength(6);
    expect(saved.available.some(({ id }) => id.startsWith("other-"))).toBe(
      false,
    );
    dialog = await openLibrary("image");
    await expect(
      dialog.getByRole("button", { name: "选择素材角色", exact: true }),
    ).toContainText("绯英");
    await expect(
      dialog.getByRole("button", { name: "选择素材角色", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
    await expect(dialog.locator(".persona-media-tile")).toHaveCount(2);
    expect(
      await dialog.evaluate(
        (element) => element.scrollWidth <= element.clientWidth + 1,
      ),
    ).toBe(true);
    const firstTile = await dialog
      .locator(".persona-media-tile")
      .first()
      .boundingBox();
    expect(firstTile?.y).toBeLessThan(750);
    await expect(dialog.locator(".persona-media-bulk")).not.toHaveAttribute(
      "open",
      "",
    );
    await page.screenshot({
      path: `artifacts/media-library/image-${width}.png`,
    });
    await showRoles(dialog);
    await dialog.getByRole("button", { name: "男性角色", exact: true }).click();
    await expect(
      dialog.locator(".persona-pack-card[data-character-id]"),
    ).toHaveCount(11);
    const male = dialog.locator('[data-character-id="character-luzhi"]');
    await expect(male).toContainText("0 张");
    expect(
      await dialog.evaluate(
        (element) => element.scrollWidth <= element.clientWidth + 1,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `artifacts/media-library/male-roles-${width}.png`,
    });
    await male.click();
    await expect(
      dialog.getByRole("button", { name: "选择素材角色", exact: true }),
    ).toContainText("陆执");
    await expect(dialog.locator(".persona-media-tile")).toHaveCount(0);
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    await page.goto("/chats/role-chat/stickers/mine");
    const mine = page.getByRole("region", { name: "我的表情", exact: true });
    await expect(mine.getByRole("combobox")).toHaveCount(0);
    const tiles = mine.locator(".sticker-tile");
    await expect(tiles.filter({ hasText: "绯英 · 共享" })).toHaveCount(3);
    await expect(tiles.filter({ hasText: "小白 · 共享" })).toHaveCount(2);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(errors).toEqual([]);
  });
}
