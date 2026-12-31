import { mkdir, readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

async function appearance(page: Page) {
  await page.goto("/settings/data");
  await page.locator(".appearance-panel > summary").click();
  await expect(
    page.getByRole("button", { name: "新建主题", exact: true }),
  ).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
  await page.route("https://**/*", (route) => route.abort());
});

test("主题导入先保存，应用后持久化，取消预览恢复且导出可以再导入", async ({
  page,
}) => {
  test.setTimeout(60000);
  await appearance(page);
  await page
    .getByLabel("导入主题文件", { exact: true })
    .setInputFiles("public/themes/lavender-night.json");
  const item = page.locator(".custom-theme-item").first();
  await expect(item).toContainText("薰衣草之夜");
  await expect(page.locator("html")).not.toHaveAttribute("data-custom-theme");
  await item
    .getByRole("button", { name: "应用主题 薰衣草之夜", exact: true })
    .click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-custom-theme",
    "lavender-night",
  );
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).toHaveAttribute(
    "data-theme-effect",
    "stars",
  );
  const accent = await page
    .locator("html")
    .evaluate((element) => element.style.getPropertyValue("--accent"));
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute(
    "data-custom-theme",
    "lavender-night",
  );
  await item.locator(".custom-theme-menu > summary").click();
  await item
    .getByRole("button", { name: "编辑主题 薰衣草之夜", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "编辑主题", exact: true });
  await dialog.getByLabel("主题名称", { exact: true }).fill("未保存的颜色");
  await dialog.getByLabel("主题主色颜色", { exact: true }).fill("#aabbcc");
  await expect
    .poll(() =>
      page
        .locator("html")
        .evaluate((element) => element.style.getPropertyValue("--accent")),
    )
    .toBe("#aabbcc");
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() =>
      page
        .locator("html")
        .evaluate((element) => element.style.getPropertyValue("--accent")),
    )
    .toBe(accent);
  await expect(item).not.toContainText("未保存的颜色");
  await item.locator(".custom-theme-menu > summary").click();
  const downloadPromise = page.waitForEvent("download");
  await item
    .getByRole("button", { name: "导出主题 薰衣草之夜", exact: true })
    .click();
  const download = await downloadPromise;
  const exported = JSON.parse(await readFile((await download.path())!, "utf8"));
  expect(exported.id).toBe("lavender-night");
  expect(exported.name).toBe("薰衣草之夜");
  await page.getByLabel("导入主题文件", { exact: true }).setInputFiles({
    name: "shared-theme.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(exported)),
  });
  await expect(page.locator(".custom-theme-item")).toHaveCount(2);
  await expect(page.locator("html")).toHaveAttribute(
    "data-custom-theme",
    "lavender-night",
  );
  await page.getByLabel("导入主题文件", { exact: true }).setInputFiles({
    name: "invalid.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...exported, script: "alert(1)" })),
  });
  await expect(
    page.getByText("主题格式无效或版本不支持，请检查主题名称、颜色和图片。", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator(".custom-theme-item")).toHaveCount(2);
  await page.getByRole("button", { name: "恢复默认", exact: true }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-custom-theme");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator(".custom-theme-item")).toHaveCount(2);
});

test("窄屏可制作主题，聊天实际使用气泡颜色、圆角和独立动效", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 320, height: 720 });
  await appearance(page);
  await page.getByRole("button", { name: "新建主题", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "新建主题", exact: true });
  await dialog.getByLabel("主题名称", { exact: true }).fill("薄荷信纸");
  await dialog
    .getByLabel("主题基础模式", { exact: true })
    .selectOption("light");
  await dialog.getByLabel("主题背景颜色", { exact: true }).fill("#f3faf6");
  await dialog.getByLabel("主题我的气泡颜色", { exact: true }).fill("#d4eee0");
  await dialog.getByLabel("主题伙伴气泡颜色", { exact: true }).fill("#e2d4ee");
  await dialog
    .getByLabel("主题背景动效", { exact: true })
    .selectOption("petals");
  await dialog.getByLabel("主题圆角", { exact: true }).fill("0");
  const wallpaper = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 2;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#f3faf6";
    context.fillRect(0, 0, 2, 2);
    return canvas.toDataURL("image/png");
  });
  await dialog.getByLabel("主题背景图片文件", { exact: true }).setInputFiles({
    name: "wallpaper.png",
    mimeType: "image/png",
    buffer: Buffer.from(wallpaper.split(",")[1]!, "base64"),
  });
  await expect(
    dialog.getByAltText("主题聊天背景", { exact: true }),
  ).toBeVisible();
  await expect(dialog).toBeVisible();
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await dialog.getByRole("button", { name: "保存并应用", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute(
    "data-theme-effect",
    "petals",
  );
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts";
    const storePath = "/src/stores/workspace.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    const now = Date.now();
    await db.personas.put({
      id: "theme-persona",
      name: "伙伴",
      avatar: "星",
      description: "",
      systemPrompt: "聊天",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.conversations.put({
      id: "theme-chat",
      kind: "private",
      personaId: "theme-persona",
      title: "主题预览",
      createdAt: now,
      lastMessageAt: now,
    });
    await db.messages.bulkPut([
      {
        id: "theme-user",
        conversationId: "theme-chat",
        senderType: "user",
        content: "今天也有好事发生。",
        status: "sent",
        createdAt: now - 2000,
      },
      {
        id: "theme-assistant",
        conversationId: "theme-chat",
        senderType: "assistant",
        senderPersonaId: "theme-persona",
        content: "换上喜欢的颜色吧。",
        status: "sent",
        createdAt: now - 1000,
      },
    ]);
    await useWorkspaceStore().refresh();
    history.pushState({}, "", "/chats/theme-chat");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  const mine = page.locator(".message-user .message-content").first();
  await expect(mine).toBeVisible();
  await expect(mine).toHaveCSS("background-color", "rgb(212, 238, 224)");
  await expect(mine).toHaveCSS("border-radius", "0px");
  await expect(
    page.locator(".message-assistant .message-content").first(),
  ).toHaveCSS("background-color", "rgb(226, 212, 238)");
  await expect(page.locator(".ambient-petals").first()).toBeVisible();
  await expect(page.locator(".ambient-moonlight").first()).toBeHidden();
  await expect(page.locator(".conversation")).toHaveCSS(
    "background-color",
    "rgb(243, 250, 246)",
  );
  await expect(page.locator(".conversation")).toHaveCSS(
    "background-image",
    /data:image\/(?:webp|png);base64/,
  );
  const ownWallpaper = await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts";
    const storePath = "/src/stores/workspace.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 2;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#f9faf3";
    context.fillRect(0, 0, 2, 2);
    const image = canvas.toDataURL("image/png");
    await db.conversations.update("theme-chat", { chatBackground: image });
    await useWorkspaceStore().refresh();
    return image;
  });
  await expect(page.locator(".conversation")).toHaveClass(
    /has-chat-background/,
  );
  await expect
    .poll(() =>
      page
        .locator(".conversation")
        .evaluate((element) => getComputedStyle(element).backgroundImage),
    )
    .toBe(`url("${ownWallpaper}")`);
  await mkdir("artifacts/custom-themes", { recursive: true });
  await page.screenshot({ path: "artifacts/custom-themes/mobile-chat.png" });
});
