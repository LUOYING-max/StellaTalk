import { mkdir, readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

async function setup(page: Page) {
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/chats");
  await expect(page.locator(".profile-entry h1").first()).toHaveText("我", {
    timeout: 20_000,
  });
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts",
      storePath = "/src/stores/workspace.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    const now = Date.now();
    await db.personas.put({
      id: "dynamic-persona",
      name: "动态伙伴",
      avatar: "星",
      description: "",
      systemPrompt: "陪伴",
      memory: "",
      connectionId: "",
      model: "",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.conversations.put({
      id: "dynamic-chat",
      kind: "private",
      personaId: "dynamic-persona",
      title: "动态背景",
      createdAt: now,
      lastMessageAt: now,
    });
    await useWorkspaceStore().refresh();
  });
}

test("手机聊天GIF/MP4/WebM保留动画并持久化，超10秒与超大小均拒绝", async ({
  page,
}) => {
  test.setTimeout(100_000);
  await setup(page);
  await page.goto("/chats/dynamic-chat");
  const dialog = page.getByRole("dialog", { name: "聊天背景", exact: true });
  const open = async () => {
    await page
      .getByRole("button", { name: "更多对话操作", exact: true })
      .click();
    await page
      .getByRole("button", { name: "更换聊天背景", exact: true })
      .click();
  };
  for (const [file, mime] of [
    ["background-loop.gif", "image/gif"],
    ["api-tutorial.mp4", "video/mp4"],
    ["background-loop.webm", "video/webm"],
  ] as const) {
    await open();
    await dialog
      .getByLabel("聊天背景图片", { exact: true })
      .setInputFiles(`tests/fixtures/${file}`);
    const preview = dialog.locator(mime.startsWith("video/") ? "video" : "img");
    const source = `data:${mime};base64,${(await readFile(`tests/fixtures/${file}`)).toString("base64")}`;
    await expect(preview).toHaveAttribute("src", source);
    await dialog
      .getByRole("button", { name: "使用此背景", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await expect(page.locator(".conversation")).toHaveClass(
      /has-chat-background/,
    );
    if (mime.startsWith("video/")) {
      const video = page.locator(".conversation-video-background video");
      await expect(video).toHaveAttribute("src", source);
      await expect
        .poll(() =>
          video.evaluate(
            (element: HTMLVideoElement) =>
              !element.paused && element.muted && element.loop,
          ),
        )
        .toBe(true);
    }
  }
  await open();
  const long = Buffer.from(await readFile("tests/fixtures/api-tutorial.mp4"));
  const time = long.indexOf("mvhd") + 16;
  long.writeUInt32BE(1000, time);
  long.writeUInt32BE(10_010, time + 4);
  await dialog
    .getByLabel("聊天背景图片", { exact: true })
    .setInputFiles({ name: "long.mp4", mimeType: "video/mp4", buffer: long });
  await expect(dialog.getByRole("alert")).toHaveText(
    "动态背景不能超过 10 秒。",
  );
  await expect(
    dialog.getByRole("button", { name: "使用此背景", exact: true }),
  ).toBeDisabled();
  await dialog.getByLabel("聊天背景图片", { exact: true }).setInputFiles({
    name: "large.gif",
    mimeType: "image/gif",
    buffer: Buffer.concat([
      await readFile("tests/fixtures/background-loop.gif"),
      Buffer.alloc(2 * 1024 * 1024),
    ]),
  });
  await expect(dialog.getByRole("alert")).toContainText("KiB");
  await dialog
    .getByRole("button", { name: "取消背景裁剪", exact: true })
    .click();
  await expect(
    page.locator(".conversation-video-background video"),
  ).toHaveAttribute("src", /^data:video\/webm/);
  await mkdir("artifacts/dynamic-backgrounds", { recursive: true });
  await page.screenshot({ path: "artifacts/dynamic-backgrounds/chat-390.png" });
});

test("个人、动态和伙伴主页显示视频封面，保存刷新仍保留", async ({ page }) => {
  test.setTimeout(90_000);
  await setup(page);
  await page.locator(".mobile-chat-header .profile-entry").click();
  const profile = page.getByRole("dialog");
  await profile
    .getByLabel("个人封面文件", { exact: true })
    .setInputFiles("tests/fixtures/api-tutorial.mp4");
  await expect(profile.locator(".profile-cover video")).toHaveAttribute(
    "src",
    /^data:video\/mp4/,
  );
  await page.reload();
  await page.locator(".mobile-chat-header .profile-entry").click();
  await expect(profile.locator(".profile-cover video")).toHaveAttribute(
    "src",
    /^data:video\/mp4/,
  );
  await page.goto("/moments");
  await expect(
    page.getByLabel("我的空间封面", { exact: true }),
  ).toHaveAttribute("src", /^data:video\/mp4/);
  await page.goto("/personas/dynamic-persona");
  await page.getByRole("button", { name: "更换主页封面", exact: true }).click();
  const editor = page.getByRole("dialog", {
    name: "动态伙伴的主页封面",
    exact: true,
  });
  await editor
    .getByLabel("选择伙伴封面图片", { exact: true })
    .setInputFiles("tests/fixtures/background-loop.webm");
  await expect(editor.locator("video").last()).toHaveAttribute(
    "src",
    /^data:video\/webm/,
  );
  await editor.getByRole("button", { name: "保存封面", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".moment-profile-cover video")).toHaveAttribute(
    "src",
    /^data:video\/webm/,
  );
  await expect
    .poll(() =>
      page
        .locator(".moment-profile-cover video")
        .evaluate(
          (element: HTMLVideoElement) => !element.paused && element.muted,
        ),
    )
    .toBe(true);
  expect(
    await page
      .locator(".persona-profile-page")
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await mkdir("artifacts/dynamic-backgrounds", { recursive: true });
  await page.screenshot({
    path: "artifacts/dynamic-backgrounds/persona-390.png",
    fullPage: true,
  });
});

test("手机制作动态主题、折叠长列表且不显示管理员制作说明", async ({ page }) => {
  test.setTimeout(90_000);
  await setup(page);
  await page.goto("/settings/data");
  await page.locator(".appearance-panel > summary").click();
  await page.getByRole("button", { name: "新建主题", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "新建主题", exact: true });
  await editor.getByLabel("主题名称", { exact: true }).fill("动态主题");
  await editor
    .getByLabel("主题背景图片文件", { exact: true })
    .setInputFiles("tests/fixtures/background-loop.webm");
  await expect(editor.locator("video").last()).toHaveAttribute(
    "src",
    /^data:video\/webm/,
  );
  await editor.getByRole("button", { name: "保存并应用", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-custom-theme", /.+/);
  if (await page.locator(".appearance-panel > summary").count())
    await page.locator(".appearance-panel > summary").click();
  for (let index = 0; index < 5; index++) {
    await page.getByLabel("导入主题文件", { exact: true }).setInputFiles({
      name: `theme-${index}.json`,
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          schemaVersion: 1,
          id: `theme-${index}`,
          name: `主题${index}`,
          mode: "light",
          colors: {
            background: "#ffffff",
            text: "#222222",
            accent: "#996677",
          },
          effect: "none",
        }),
      ),
    });
    await expect(
      page.getByRole("button", { name: "导入主题", exact: true }),
    ).toBeEnabled();
  }
  await expect(page.locator(".custom-theme-item")).toHaveCount(4);
  await page
    .getByRole("button", { name: "展开全部 6 个主题", exact: true })
    .click();
  await expect(page.locator(".custom-theme-item")).toHaveCount(6);
  await page.getByRole("button", { name: "收起主题", exact: true }).click();
  await expect(page.locator(".custom-theme-item")).toHaveCount(4);
  await expect(
    page.getByRole("button", { name: "动效制作说明", exact: true }),
  ).toHaveCount(0);
  await mkdir(".cache/background-video-posters", { recursive: true });
  await page.screenshot({
    path: ".cache/background-video-posters/appearance-390.png",
  });
  await page.goto("/chats/dynamic-chat");
  await expect(
    page.locator(".conversation-video-background video"),
  ).toHaveAttribute("src", /^data:video\/webm/);
});
