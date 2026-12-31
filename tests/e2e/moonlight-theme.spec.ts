import { mkdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

const directory = "artifacts/moonlight-theme";
async function setTheme(
  page: Page,
  theme: "dark" | "starry" | "sakura" | "system",
) {
  await page.evaluate(async (value) => {
    const path = "/src/stores/workspace.ts";
    const { useWorkspaceStore } = await import(/* @vite-ignore */ path);
    await useWorkspaceStore().setSettings({ theme: value });
  }, theme);
  await expect(page.locator("html")).toHaveAttribute(
    "data-theme",
    theme === "system" ? "dark" : theme,
  );
}
async function navigate(page: Page, path: string) {
  await page.evaluate((value) => {
    history.pushState({}, "", value);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
  await expect(page).toHaveURL(new RegExp(`${path}$`));
}
async function seedConversation(page: Page) {
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts";
    const storePath = "/src/stores/workspace.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    const now = Date.now();
    await db.personas.put({
      id: "moonlight-preview-persona",
      name: "望舒",
      avatar: "月",
      description: "把这一晚留给月光",
      systemPrompt: "自然聊天",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.conversations.put({
      id: "moonlight-preview-chat",
      kind: "private",
      personaId: "moonlight-preview-persona",
      title: "月光落在窗边",
      createdAt: now,
      lastMessageAt: now,
    });
    await db.messages.bulkPut([
      {
        id: "moonlight-user",
        conversationId: "moonlight-preview-chat",
        senderType: "user",
        content: "今晚的月色很好，想慢慢聊一会儿。",
        status: "sent",
        createdAt: now - 2000,
      },
      {
        id: "moonlight-ai",
        conversationId: "moonlight-preview-chat",
        senderType: "assistant",
        senderPersonaId: "moonlight-preview-persona",
        content:
          "好呀。把窗推开一点，让月光落在桌边。\n\n今天有什么小事，想和我分享吗？",
        status: "sent",
        createdAt: now - 1000,
      },
    ]);
    await useWorkspaceStore().refresh();
  });
}

test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
  // Every request stays inside the disposable browser workspace or its fixtures.
  await page.route("https://**/*", (route) => route.abort());
  await mkdir(directory, { recursive: true });
});

test("婵娟之影在桌面和两种手机宽度保留阅读与交互，其他主题保持独立", async ({
  page,
}) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto("/chats");
  await expect(
    page
      .locator(".sidebar")
      .getByRole("button", { name: "切换主题", exact: true }),
  ).toBeVisible();
  await seedConversation(page);
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "切换主题", exact: true })
    .click();
  const darkChoice = page
    .getByRole("group", { name: "主题", exact: true })
    .getByRole("button", { name: "深色", exact: true });
  await darkChoice.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.evaluate(() =>
    window.dispatchEvent(new Event("stellatalk:profile")),
  );
  const profile = page.locator(".profile-drawer");
  await expect(profile).toBeVisible();
  await profile.locator(".profile-themes > summary").click();
  await expect(
    profile.getByRole("button", { name: "切换深色主题", exact: true }),
  ).toHaveAttribute("title", /婵娟之影/);
  await page.keyboard.press("Escape");
  await expect(profile).toHaveCount(0);

  for (const viewport of [
    { width: 1366, height: 900 },
    { width: 390, height: 844 },
    { width: 320, height: 568 },
  ]) {
    await page.setViewportSize(viewport);
    await navigate(page, "/chats");
    const moonlight = page.locator(".ambient-moonlight");
    await expect(moonlight).toBeVisible();
    await expect(page.locator(".ambient-stars")).toBeHidden();
    await expect(page.locator(".ambient-petals")).toBeHidden();
    const layers = await page
      .locator(".ambient-backdrop")
      .evaluate((element) => {
        const moon = element.querySelector(".ambient-moon")!;
        const bounds = moon.getBoundingClientRect();
        const x = Math.max(
          1,
          Math.min(innerWidth - 1, bounds.left + bounds.width / 2),
        );
        const y = Math.max(
          1,
          Math.min(innerHeight - 1, bounds.top + bounds.height / 2),
        );
        return {
          inert: element.hasAttribute("inert"),
          hidden: element.getAttribute("aria-hidden"),
          allIgnorePointer: [element, ...element.querySelectorAll("*")].every(
            (item) => getComputedStyle(item).pointerEvents === "none",
          ),
          stealsHit: element.contains(document.elementFromPoint(x, y)),
          moonWidth: bounds.width,
          visibleMotes: [
            ...element.querySelectorAll(".ambient-moon-mote"),
          ].filter((item) => getComputedStyle(item).display !== "none").length,
          overflow: document.documentElement.scrollWidth > innerWidth,
        };
      });
    expect(layers).toMatchObject({
      inert: true,
      hidden: "true",
      allIgnorePointer: true,
      stealsHit: false,
      overflow: false,
    });
    expect(layers.moonWidth).toBeGreaterThan(20);
    expect(layers.visibleMotes).toBeLessThanOrEqual(
      viewport.width <= 720 ? 8 : 12,
    );
    await page.screenshot({
      path: `${directory}/dark-${viewport.width}-chats.png`,
    });
    await navigate(page, "/chats/moonlight-preview-chat");
    const input = page.getByRole("textbox", { name: "聊天消息" });
    await expect(input).toBeVisible();
    await expect(
      page
        .locator(".message-content")
        .filter({ hasText: "把窗推开一点，让月光落在桌边。" }),
    ).toBeVisible();
    await input.fill("月色很安静");
    await expect(input).toHaveValue("月色很安静");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `${directory}/dark-${viewport.width}-conversation.png`,
    });
    await input.fill("");
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await navigate(page, "/chats");
  for (const theme of ["starry", "sakura"] as const) {
    await setTheme(page, theme);
    await expect(page.locator(".ambient-moonlight")).toBeHidden();
    await expect(
      page.locator(theme === "starry" ? ".ambient-stars" : ".ambient-petals"),
    ).toBeVisible();
    await page.screenshot({ path: `${directory}/${theme}-390-chats.png` });
  }
  expect(errors).toEqual([]);
});

test("系统深色沿用月色，减弱动态效果时静止且后台能暂停动画", async ({
  page,
}) => {
  await page.emulateMedia({
    colorScheme: "dark",
    reducedMotion: "no-preference",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/chats");
  await expect(page.locator(".profile-entry h1")).toHaveText("我");
  await setTheme(page, "system");
  await expect(page.locator(".ambient-moonlight")).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.locator(".ambient-backdrop")).toHaveClass(/is-paused/);
  await expect
    .poll(() =>
      page
        .locator(".ambient-moonlight")
        .evaluate((element) =>
          element
            .getAnimations({ subtree: true })
            .every((animation) => animation.playState === "paused"),
        ),
    )
    .toBe(true);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => false,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.locator(".ambient-backdrop")).not.toHaveClass(/is-paused/);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect
    .poll(() =>
      page
        .locator(".ambient-moonlight")
        .evaluate((element) => element.getAnimations({ subtree: true }).length),
    )
    .toBe(0);
  await expect(page.locator(".ambient-moon")).toBeVisible();
  await page.screenshot({
    path: `${directory}/system-dark-reduced-motion-390.png`,
  });
});
