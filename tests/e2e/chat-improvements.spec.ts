import { test, expect, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test("更换聊天背景弹窗恢复默认并持久化，窄屏按钮完整可用", async ({ page }) => {
  test.setTimeout(60000);
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/chats");
  await expect(page.locator(".profile-entry h1")).toHaveText("我", {
    timeout: 20000,
  });
  await page.evaluate(async () => {
    const path = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ path);
    const now = Date.now();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 8;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#bee3dc";
    context.fillRect(0, 0, 8, 8);
    const background = canvas.toDataURL("image/png");
    await db.personas.put({
      id: "reset-background-persona",
      name: "背景测试伙伴",
      avatar: "伴",
      description: "",
      systemPrompt: "",
      memory: "",
      connectionId: "",
      model: "",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.personas.put({
      ...(await db.personas.get("reset-background-persona")),
      id: "other-background-persona",
      name: "其他伙伴",
    });
    await db.conversations.bulkPut(
      ["reset-background-chat", "other-background-chat"].map((id) => ({
        id,
        kind: "private",
        title: id === "reset-background-chat" ? "背景恢复测试" : "其他会话",
        personaId:
          id === "reset-background-chat"
            ? "reset-background-persona"
            : "other-background-persona",
        chatBackground: background,
        createdAt: now,
        lastMessageAt: now,
      })),
    );
    window.dispatchEvent(new Event("stellatalk:changed"));
  });
  await page.goto("/chats/reset-background-chat");
  await expect(page.locator(".conversation")).toHaveClass(
    /has-chat-background/,
  );
  await page.getByRole("button", { name: "更多对话操作" }).click();
  await page.getByRole("button", { name: "更换聊天背景", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "聊天背景", exact: true });
  const reset = dialog.getByRole("button", {
    name: "恢复默认背景",
    exact: true,
  });
  await expect(reset).toBeEnabled();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(
      (value) => {
        document.documentElement.dataset.theme = value;
      },
      width === 320 ? "dark" : "light",
    );
    const bounds = await dialog.evaluate((element) => {
      const parent = element.getBoundingClientRect();
      return {
        overflow: element.scrollWidth > element.clientWidth,
        buttonsFit: [...element.querySelectorAll("footer button")].every(
          (button) => {
            const child = button.getBoundingClientRect();
            return child.left >= parent.left && child.right <= parent.right;
          },
        ),
      };
    });
    expect(bounds).toEqual({ overflow: false, buttonsFit: true });
    await page.screenshot({
      path: `artifacts/chat-background/reset-${width}.png`,
    });
  }
  await reset.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".conversation")).not.toHaveClass(
    /has-chat-background/,
  );
  const backgrounds = await page.evaluate(async () => {
    const path = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ path);
    return {
      current: (await db.conversations.get("reset-background-chat"))
        ?.chatBackground,
      other: (await db.conversations.get("other-background-chat"))
        ?.chatBackground,
    };
  });
  expect(backgrounds.current || "").toBe("");
  expect(backgrounds.other).toMatch(/^data:image\/png/);
  await page.reload();
  await expect(page.locator(".conversation")).toBeVisible();
  await expect(page.locator(".conversation")).not.toHaveClass(
    /has-chat-background/,
  );
  await page.getByRole("button", { name: "更多对话操作" }).click();
  await page.getByRole("button", { name: "更换聊天背景", exact: true }).click();
  await expect(reset).toBeDisabled();
});

async function expectWallpaperLayers(page: Page) {
  const layers = await page.locator(".conversation").evaluate((element) => {
    const style = getComputedStyle(element);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d")!;
    const selectors = [
      [".conversation-header", ".conversation-title p"],
      [".message-content", "p"],
      [".message-meta", "span"],
      ...(window.innerWidth <= 760 ? [[".message-time", ""]] : []),
      [window.innerWidth > 760 ? ".composer-area" : ".composer", "textarea"],
    ];
    const wash = getComputedStyle(element, "::before").backgroundColor;
    const fill = (color: string) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
    };
    const luminance = () => {
      const rgb = [...context.getImageData(0, 0, 1, 1).data]
        .slice(0, 3)
        .map((value) => {
          const channel = value / 255;
          return channel <= 0.04045
            ? channel / 12.92
            : ((channel + 0.055) / 1.055) ** 2.4;
        });
      return rgb[0]! * 0.2126 + rgb[1]! * 0.7152 + rgb[2]! * 0.0722;
    };
    return {
      theme: document.documentElement.dataset.theme ?? "light",
      wash,
      wallpaper: style.backgroundImage,
      size: style.backgroundSize,
      position: style.backgroundPosition,
      repeat: style.backgroundRepeat,
      scrollWallpaper: getComputedStyle(
        element.querySelector(".messages-scroll")!,
      ).backgroundImage,
      bottom: Math.round(element.getBoundingClientRect().bottom),
      surfaces: selectors.map(([selector, text]) => {
        const surface = element.querySelector(selector!)!;
        const surfaceStyle = getComputedStyle(surface);
        const background = surfaceStyle.backgroundColor;
        const color = getComputedStyle(
          text ? surface.querySelector(text)! : surface,
        ).color;
        fill(color);
        const foreground = luminance();
        const contrasts = ["#000", "#fff"].map((extreme) => {
          fill(extreme);
          fill(wash);
          fill(background);
          const behind = luminance();
          return (
            (Math.max(foreground, behind) + 0.05) /
            (Math.min(foreground, behind) + 0.05)
          );
        });
        context.clearRect(0, 0, 1, 1);
        fill(background);
        return {
          selector,
          color,
          background,
          transition: surfaceStyle.transition,
          transitionDuration: surfaceStyle.transitionDuration,
          alpha: context.getImageData(0, 0, 1, 1).data[3]!,
          contrast: Math.min(...contrasts),
        };
      }),
    };
  });
  expect(layers.wallpaper).toContain("data:image/");
  expect(layers.size).toBe("cover");
  expect(layers.position).toBe("50% 50%");
  expect(layers.repeat).toBe("no-repeat");
  expect(layers.scrollWallpaper).toBe("none");
  expect(layers.bottom).toBe(page.viewportSize()!.height);
  await test.info().attach(`wallpaper-contrast-${layers.theme}`, {
    body: JSON.stringify(
      {
        theme: layers.theme,
        viewport: page.viewportSize(),
        wash: layers.wash,
        surfaces: layers.surfaces,
      },
      null,
      2,
    ),
    contentType: "application/json",
  });
  for (const surface of layers.surfaces) {
    expect(surface.alpha).toBeGreaterThan(0);
    expect(surface.alpha).toBeLessThan(255);
    expect(
      surface.contrast,
      JSON.stringify({ theme: layers.theme, wash: layers.wash, ...surface }),
    ).toBeGreaterThanOrEqual(4.5);
  }
}

test("聊天背景、引用快照、角色标签清理、会话手势与任务入口", async ({
  page,
}) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(60000);
  await mockWorkspaceAccount(page);
  const prompts: { messages: { role: string; content: string }[] }[] = [];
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
    prompts.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      headers: { "access-control-allow-origin": "*" },
      body: `data: ${JSON.stringify({ choices: [{ delta: { content: (prompts.length === 1 ? "[角色：visual-persona]\n" : "") + "第" + prompts.length + "轮回复：可以一起慢慢规划。" + (prompts.length === 1 ? "先选一个喜欢的地方。然后留点休息时间。" : "") }, finish_reason: null }] })}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`,
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/chats", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".loading-state")).toHaveCount(0);
  // Wait for the lazy route and the app's refresh listeners before seeding.
  await expect(page.locator(".profile-entry h1")).toHaveText("我", {
    timeout: 20000,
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
          id: "visual-connection",
          providerType: "openai",
          displayName: "视觉测试连接",
          baseUrl: "https://example.com/v1",
          apiKeyRef: "visual-key",
          defaultModel: "visual-model",
          enabled: true,
          requestTimeoutMs: 120000,
          maxRetries: 0,
          createdAt: now,
          updatedAt: now,
        });
        transaction.objectStore("personas").put({
          id: "visual-persona",
          name: "春日伙伴",
          avatar: "春",
          description: "",
          systemPrompt: "简洁回复",
          connectionId: "visual-connection",
          model: "visual-model",
          temperature: 0.7,
          maxOutputTokens: 1024,
          memoryEnabled: true,
          createdAt: now,
          updatedAt: now,
        });
        transaction.objectStore("conversations").put({
          id: "visual-chat",
          kind: "private",
          title: "春日伙伴",
          personaId: "visual-persona",
          createdAt: now,
          lastMessageAt: now,
        });
        transaction.objectStore("messages").put({
          id: "visual-message",
          conversationId: "visual-chat",
          senderType: "assistant",
          senderPersonaId: "visual-persona",
          content:
            "[角色：visual-persona]\n今天也记得好好照顾自己。我们可以一起规划周末的散步。",
          status: "sent",
          createdAt: now,
        });
      });
    } finally {
      database.close();
    }
    window.dispatchEvent(new Event("stellatalk:changed"));
  });
  await expect(
    page.locator('.recent-main[href="/chats/visual-chat"]'),
  ).toBeVisible({ timeout: 15000 });
  await page.evaluate(async () => {
    const path = "/src/core/security/credentials.ts";
    const { credentials } = await import(/* @vite-ignore */ path);
    await credentials.set("visual-key", "sk-local-ui-test-no-real-secret");
  });
  await page.locator('.recent-main[href="/chats/visual-chat"]').click();
  // Vite compiles this lazy route and its native plugin imports on first use.
  await expect(page).toHaveURL(/\/chats\/visual-chat$/, { timeout: 20000 });
  await expect(page.locator(".message-assistant .message-content")).toHaveText([
    "今天也记得好好照顾自己。",
    "我们可以一起规划周末的散步。",
  ]);
  const expectBubbleLayout = async () => {
    const layout = await page
      .locator("#message-visual-message")
      .evaluate((article) => {
        const bubbles = [...article.querySelectorAll(".message-content")].map(
          (bubble) => bubble.getBoundingClientRect(),
        );
        const scroll = article.closest(".messages-scroll")!;
        return {
          gap: bubbles[1]!.top - bubbles[0]!.bottom,
          aligned: Math.abs(bubbles[1]!.left - bubbles[0]!.left) < 1,
          fits: scroll.scrollWidth <= scroll.clientWidth,
          ownWidth: bubbles[0]!.width < bubbles[1]!.width,
        };
      });
    expect(layout.gap).toBeGreaterThan(0);
    expect(layout.aligned).toBe(true);
    expect(layout.fits).toBe(true);
    expect(layout.ownWidth).toBe(true);
  };
  await expectBubbleLayout();
  await expect(
    page.locator(".conversation-workspace > .conversation-list"),
  ).toBeHidden();
  expect(
    await page
      .locator(".conversation-header")
      .evaluate((element) => element.getBoundingClientRect().top),
  ).toBe(0);
  await page
    .locator("#message-visual-message .message-body")
    .first()
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "引用", exact: true }).click();
  await expect(page.getByLabel("正在引用")).toContainText("春日伙伴");
  await page.getByLabel("聊天消息", { exact: true }).fill("我们去公园散步吧。");
  await page.getByRole("button", { name: "更多对话操作" }).click();
  await page.getByRole("button", { name: "更换聊天背景" }).click();
  const source = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 1600;
    const context = canvas.getContext("2d")!;
    for (let row = 0; row < 4; row++) {
      context.fillStyle = ["#bee3dc", "#c9d8ef", "#e7c9dd", "#f3dfb3"][row]!;
      context.fillRect(0, row * 400, 1200, 400);
    }
    context.fillStyle = "#558c77";
    context.fillRect(100, 180, 180, 1080);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  await page.getByLabel("聊天背景图片", { exact: true }).setInputFiles({
    name: "background.png",
    mimeType: "image/png",
    buffer: Buffer.from(source, "base64"),
  });
  const preview = page.getByLabel("背景裁剪预览", { exact: true });
  await expect(preview).toBeVisible();
  const pixels = await preview.evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    const context = canvas.getContext("2d")!;
    return [
      context.getImageData(50, 50, 1, 1).data[3],
      canvas.width,
      canvas.height,
    ];
  });
  expect(pixels).toEqual([255, 900, 1200]);
  await page.getByLabel("背景缩放", { exact: true }).evaluate((element) => {
    (element as HTMLInputElement).value = "1.6";
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const box = await preview.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box!.x + box!.width / 2 + 30,
    box!.y + box!.height / 2 + 15,
    { steps: 4 },
  );
  await page.mouse.up();
  await expect(
    page.getByLabel("背景水平位置", { exact: true }),
  ).not.toHaveValue("0.5");
  await page.screenshot({
    path: ".cache/chat-background-crop-mobile.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "使用此背景", exact: true }).click();
  await expect(page.locator(".background-crop-dialog")).toHaveCount(0);
  await expect(page.locator(".conversation")).toHaveClass(
    /has-chat-background/,
  );
  const wallpaperPill = page.locator(
    "#message-visual-message .message-wallpaper-pill",
  );
  await expect(wallpaperPill).toBeVisible();
  await expect(wallpaperPill).toHaveAttribute("aria-hidden", "true");
  await expect(
    page.locator("#message-visual-message .message-cache-tokens"),
  ).toHaveCount(0);
  await expectWallpaperLayers(page);
  await expect(page.getByLabel("正在引用")).toContainText("周末的散步");
  await page.screenshot({
    path: ".cache/chat-background-mobile.png",
    fullPage: true,
  });
  for (const theme of ["dark", "starry", "sakura", "light"]) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await expectWallpaperLayers(page);
    if (theme !== "light")
      await page.screenshot({
        path: `.cache/chat-background-${theme}-mobile.png`,
      });
  }
  await page.getByLabel("聊天消息", { exact: true }).focus();
  await expect(
    page
      .locator(".composer-area")
      .getByRole("button", { name: "查看聊天记录" }),
  ).toHaveCount(0);
  const expectAnchoredChat = async (height: number) => {
    await expect(
      page.locator(".conversation-workspace > .conversation-list"),
    ).toBeHidden();
    await expect
      .poll(() =>
        page
          .locator(".conversation-header")
          .evaluate((element) =>
            Math.round(element.getBoundingClientRect().top),
          ),
      )
      .toBe(0);
    await expect
      .poll(() =>
        page
          .locator(".composer-area")
          .evaluate((element) =>
            Math.round(element.getBoundingClientRect().bottom),
          ),
      )
      .toBe(height);
    await expect
      .poll(() =>
        page.evaluate(() => ({
          y: window.scrollY,
          root: document.documentElement.scrollTop,
          body: document.body.scrollTop,
        })),
      )
      .toEqual({ y: 0, root: 0, body: 0 });
  };
  await expectAnchoredChat(844);
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", {
      configurable: true,
      get: () => 510,
    });
    viewport.dispatchEvent(new Event("resize"));
  });
  await expect
    .poll(async () =>
      page
        .locator(".app-shell")
        .evaluate((element) =>
          Math.round(element.getBoundingClientRect().height),
        ),
    )
    .toBe(510);
  await expect
    .poll(async () =>
      page
        .locator(".composer-area")
        .evaluate((element) =>
          Math.round(element.getBoundingClientRect().bottom),
        ),
    )
    .toBeLessThanOrEqual(510);
  await expectAnchoredChat(510);
  await page.evaluate(() => {
    document.body.scrollTop = 280;
    document.documentElement.scrollTop = 280;
    window.scrollTo(0, 280);
    window.visualViewport!.dispatchEvent(new Event("scroll"));
  });
  await expectAnchoredChat(510);
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Reflect.deleteProperty(viewport, "height");
    viewport.dispatchEvent(new Event("resize"));
    (document.activeElement as HTMLElement | null)?.blur();
  });
  await expectAnchoredChat(844);
  await page.getByRole("button", { name: "更多对话操作" }).click();
  await page.getByRole("button", { name: "查看聊天记录", exact: true }).click();
  await expect(page.locator(".dropdown")).toHaveCount(0);
  await expect
    .poll(() =>
      page.locator(".messages-scroll").evaluate((element) => element.scrollTop),
    )
    .toBe(0);
  await expect(
    page.getByRole("dialog", { name: "聊天记录", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "关闭聊天记录", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "聊天记录", exact: true }),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByLabel("正在引用")).toBeVisible();
  await expectBubbleLayout();
  await expectWallpaperLayers(page);
  await page.screenshot({
    path: ".cache/chat-background-desktop.png",
    fullPage: true,
  });
  await page.evaluate(() => {
    const timestamps: number[] = [];
    (
      window as Window & { __bubbleAppearances?: number[] }
    ).__bubbleAppearances = timestamps;
    const observer = new MutationObserver(() => {
      const reply = [...document.querySelectorAll(".message-assistant")].at(-1);
      if (!reply || reply.id === "message-visual-message") return;
      const count = reply.querySelectorAll(".message-content").length;
      while (timestamps.length < count) timestamps.push(performance.now());
      if (timestamps.length === 3) observer.disconnect();
    });
    observer.observe(document.querySelector(".messages-scroll")!, {
      childList: true,
      subtree: true,
    });
  });
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message-assistant").last()).toContainText(
    "第1轮回复",
  );
  await expect(
    page.locator(".message-assistant").last().locator(".message-content"),
  ).toHaveText([
    "第1轮回复：可以一起慢慢规划。",
    "先选一个喜欢的地方。",
    "然后留点休息时间。",
  ]);
  const appearances = await page.evaluate(
    () =>
      (window as Window & { __bubbleAppearances?: number[] })
        .__bubbleAppearances!,
  );
  expect(appearances).toHaveLength(3);
  expect(appearances[1]! - appearances[0]!).toBeGreaterThanOrEqual(140);
  expect(appearances[2]! - appearances[1]!).toBeGreaterThanOrEqual(140);
  expect(prompts).toHaveLength(1);
  expect(prompts[0]!.messages[0]).toMatchObject({
    role: "system",
    content: expect.stringContaining("简洁回复"),
  });
  expect(prompts[0]!.messages.at(-1)!.content).toContain(
    "引用消息（春日伙伴）",
  );
  expect(prompts[0]!.messages.at(-1)!.content).toContain("周末的散步");
  await expect(page.locator(".message-user .message-reply")).toContainText(
    "周末的散步",
  );
  await page
    .getByLabel("聊天消息", { exact: true })
    .fill("再安排一个休息时间。");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message-assistant").last()).toContainText(
    "第2轮回复",
  );
  expect(prompts).toHaveLength(2);
  const assistantHistory = prompts[1]!.messages.filter(
    (message) => message.role === "assistant",
  );
  expect(assistantHistory.length).toBeGreaterThan(0);
  for (const message of assistantHistory) {
    expect(message.content).not.toMatch(/\[角色[：:]/);
    expect(message.content).not.toContain("visual-persona");
  }
  expect(
    prompts[1]!.messages.some(
      (message) =>
        message.role === "assistant" &&
        message.content.includes(
          "第1轮回复：可以一起慢慢规划。先选一个喜欢的地方。然后留点休息时间。",
        ),
    ),
  ).toBe(true);
  expect(
    prompts[1]!.messages.some(
      (message) =>
        message.role === "user" && message.content.includes("我们去公园散步吧"),
    ),
  ).toBe(true);
  expect(prompts[1]!.messages.at(-1)!.content).toBe("再安排一个休息时间。");
  await page.setViewportSize({ width: 390, height: 844 });
  await expectAnchoredChat(844);
  await page.getByLabel("聊天消息", { exact: true }).fill("手机上继续第三轮。");
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, "height", {
      configurable: true,
      get: () => 510,
    });
    window.visualViewport!.dispatchEvent(new Event("resize"));
  });
  await expectAnchoredChat(510);
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message-assistant").last()).toContainText(
    "第3轮回复",
  );
  await expectAnchoredChat(510);
  expect(prompts).toHaveLength(3);
  for (const height of [510, 844, 470, 844]) {
    await page.evaluate((visibleHeight) => {
      Object.defineProperty(window.visualViewport!, "height", {
        configurable: true,
        get: () => visibleHeight,
      });
      window.visualViewport!.dispatchEvent(new Event("resize"));
    }, height);
    await expectAnchoredChat(height);
  }
  await page.evaluate(() => {
    Reflect.deleteProperty(window.visualViewport!, "height");
    window.visualViewport!.dispatchEvent(new Event("resize"));
  });
  await page.getByRole("link", { name: "返回聊天列表" }).click();
  await expect(page.locator(".profile-entry")).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "移动端导航" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "新建聊天", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "新建聊天" });
  await expect(picker).toBeVisible();
  await expect(picker.getByRole("button", { name: /背景/ })).toHaveCount(0);
  await picker.getByRole("button", { name: "群聊", exact: true }).click();
  await expect(picker.getByRole("button", { name: /背景/ })).toHaveCount(0);
  await picker.getByRole("button", { name: "关闭弹窗", exact: true }).click();
  const row = page.locator(".recent-row").filter({ hasText: "春日伙伴" });
  await row.dispatchEvent("pointerdown", {
    pointerId: 8,
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    clientX: 20,
    clientY: 20,
  });
  await row.dispatchEvent("pointermove", {
    pointerId: 8,
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    clientX: 130,
    clientY: 22,
  });
  await row.dispatchEvent("pointerup", {
    pointerId: 8,
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    clientX: 130,
    clientY: 22,
  });
  await expect(page.locator(".profile-drawer")).toBeVisible();
  await expect(page.locator(".profile-drawer")).not.toHaveClass(/is-opening/);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".profile-drawer")).toHaveCount(0);
  await row.click({ button: "right" });
  await expect(page.getByRole("menuitem")).toHaveText([
    "置顶",
    "标为未读",
    "删除",
  ]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.getByRole("button", { name: "我的资料" }).click();
  const cover = page.locator(".profile-cover");
  await cover.dispatchEvent("pointerdown", {
    pointerId: 9,
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    clientX: 230,
    clientY: 30,
  });
  await cover.dispatchEvent("pointermove", {
    pointerId: 9,
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    clientX: 165,
    clientY: 32,
  });
  await cover.dispatchEvent("pointerup", {
    pointerId: 9,
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    clientX: 100,
    clientY: 35,
  });
  await expect(page.locator(".profile-drawer")).toHaveCount(0);
  await page.evaluate(() => {
    history.pushState({}, "", "/spaces/new/edit");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(
    page.getByRole("heading", { name: "新建群聊", exact: true }),
  ).toBeVisible();
  await page.getByLabel("群聊名称", { exact: false }).fill("有背景的群聊");
  await page.locator(".persona-choice").filter({ hasText: "春日伙伴" }).click();
  await expect(page.getByRole("button", { name: /背景/ })).toHaveCount(0);
  await page.getByRole("button", { name: "保存群聊", exact: true }).click();
  const group = page.locator(".space-card").filter({ hasText: "有背景的群聊" });
  await expect(group).toBeVisible();
  await page.reload();
  await expect(group).toBeVisible();
  await group.getByRole("button", { name: "打开群聊", exact: true }).click();
  await expect(page.locator(".conversation")).not.toHaveClass(
    /has-chat-background/,
  );
  await page.getByRole("button", { name: "更多对话操作" }).click();
  await page.getByRole("button", { name: "更换聊天背景" }).click();
  await page.getByLabel("聊天背景图片", { exact: true }).setInputFiles({
    name: "group-background.png",
    mimeType: "image/png",
    buffer: Buffer.from(source, "base64"),
  });
  await expect(page.getByLabel("背景裁剪预览", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "使用此背景", exact: true }).click();
  await page.reload();
  await expect(page.locator(".conversation")).toHaveClass(
    /has-chat-background/,
  );
  await page.getByRole("link", { name: "返回聊天列表" }).click();
  await page
    .getByRole("navigation", { name: "移动端导航" })
    .getByRole("link", { name: "消息", exact: true })
    .click();
  await page.getByRole("button", { name: "我的资料", exact: true }).click();
  await page
    .locator(".profile-footer")
    .getByRole("link", { name: "设置", exact: true })
    .click();
  await expect(page).toHaveURL(/\/settings\/data$/);
  await expect(page.locator(".settings-shortcuts")).toHaveCount(0);
  await page
    .getByRole("navigation", { name: "移动端导航" })
    .getByRole("link", { name: "消息", exact: true })
    .click();
  await page.getByRole("button", { name: "我的资料", exact: true }).click();
  const tasksLink = page
    .getByRole("navigation", { name: "伙伴与任务" })
    .getByRole("link", { name: "定时任务", exact: true });
  await expect(tasksLink).toBeVisible();
  await expect(tasksLink).toHaveAttribute("href", "/tasks");
  await tasksLink.click();
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(
    page.getByRole("heading", { name: "定时任务", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^全部任务/ })).toBeVisible();
  await page
    .locator(".page-heading")
    .getByRole("link", { name: "新建任务", exact: true })
    .click();
  await expect(page).toHaveURL(/\/tasks\/new\/edit$/);
  await page.getByLabel("任务名称", { exact: false }).fill("入口回归任务");
  await expect(page.getByLabel("任务名称", { exact: false })).toHaveValue(
    "入口回归任务",
  );
  await page.goBack();
  await expect(page).toHaveURL(/\/tasks$/);
});
