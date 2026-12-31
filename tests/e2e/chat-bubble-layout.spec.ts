import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

async function seedChat(page: Page) {
  await mockWorkspaceAccount(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/chats");
  await expect(page.locator(".profile-entry h1").first()).toBeVisible({
    timeout: 20_000,
  });
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts";
    const storePath = "/src/stores/workspace.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    const now = Date.now() - 60_000;
    await db.personas.put({
      id: "bubble-persona",
      name: "星星",
      avatar: "星",
      description: "",
      systemPrompt: "",
      connectionId: "",
      model: "",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.conversations.put({
      id: "bubble-chat",
      kind: "private",
      title: "星星",
      personaId: "bubble-persona",
      chatPetEnabled: true,
      chatPetId: "character-dusk-star",
      createdAt: now,
      lastMessageAt: now + 8_000,
    });
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = 320;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#d6e9f2";
    context.fillRect(0, 0, 480, 320);
    context.fillStyle = "#f6d88b";
    context.beginPath();
    context.arc(350, 80, 40, 0, Math.PI * 2);
    context.fill();
    const blob = await new Promise<Blob>((resolve) =>
      canvas.toBlob((value) => resolve(value!), "image/png"),
    );
    await db.media.put({
      id: "bubble-photo",
      blob,
      mimeType: blob.type,
      size: blob.size,
      name: "午后的天空.png",
      width: 480,
      height: 320,
      createdAt: now,
    });
    const contents = [
      "在吗？",
      "刚到家。看到晚霞了。",
      "下次一起慢慢走回家吧，看看路边新开的花，聊聊今天遇见的人和事，也给自己留一点不用着急的时间。\n\n要是路过街角的小店，我们就停下来买两杯热茶，再坐一会儿看看天色。下雨的话就靠窗坐一会儿，听听雨声。只要在一起，平常的小事也会很开心。",
      "https://example.test/" + "a-very-long-unbroken-path".repeat(7),
      '```js\nconst greeting = "' +
        "hello-world-".repeat(18) +
        '";\nconsole.log(greeting);\n```\n\n| 时间 | 想做的事 |\n| --- | --- |\n| 周末 | 一起散步，拍下好看的晚霞 |',
      "送你一片晴朗的天空。",
      "收到。",
      "好呀。明天见！",
    ];
    await db.messages.bulkPut(
      contents.map((content, index) => ({
        id: `bubble-${index}`,
        conversationId: "bubble-chat",
        senderType: [1, 3, 6].includes(index) ? "user" : "assistant",
        senderPersonaId: [1, 3, 6].includes(index)
          ? undefined
          : "bubble-persona",
        content,
        status: "sent",
        createdAt: now + index * 1_000,
        ...(index === 3
          ? {
              replyTo: {
                messageId: "bubble-2",
                senderName: "星星",
                content: "下次一起慢慢走回家吧。",
              },
            }
          : {}),
        ...(index === 4
          ? {
              toolExecutions: [
                {
                  id: "bubble-tool",
                  name: "get_current_time",
                  label: "查看当前时间",
                  status: "success",
                  startedAt: now,
                  completedAt: now + 300,
                  summary: "已经为你查好时间。",
                },
              ],
            }
          : {}),
        ...(index === 5
          ? {
              attachments: [
                {
                  id: "bubble-photo",
                  kind: "image",
                  name: "午后的天空.png",
                  mimeType: blob.type,
                  size: blob.size,
                  width: 480,
                  height: 320,
                },
              ],
            }
          : {}),
      })),
    );
    await useWorkspaceStore().setSettings({ layoutSize: "compact" });
    await useWorkspaceStore().refresh();
  });
  await page.locator('.recent-main[href="/chats/bubble-chat"]').click();
  await expect(page.locator("article.message")).toHaveCount(8, {
    timeout: 20_000,
  });
  await expect(page.locator("#message-bubble-7")).toBeInViewport();
}

async function checkBounds(page: Page) {
  const bounds = await page.locator(".messages-scroll").evaluate((element) => {
    const frame = element.getBoundingClientRect();
    const items = [
      ...element.querySelectorAll(
        ".message-content, .message-surface--combined, .message-avatar, .message-reply, .message-media, .agent-tool-activity",
      ),
    ];
    return {
      documentOverflow:
        document.documentElement.scrollWidth > window.innerWidth,
      scrollOverflow: element.scrollWidth > element.clientWidth,
      clipped: items
        .filter((item) => {
          const box = item.getBoundingClientRect();
          return box.left < frame.left - 1 || box.right > frame.right + 1;
        })
        .map((item) => item.className),
      overlaps: [...element.querySelectorAll("article.message")].some(
        (item) => {
          const avatar = item.querySelector(".message-avatar")!;
          const body = item.querySelector(".message-body")!;
          const a = avatar.getBoundingClientRect();
          const b = body.getBoundingClientRect();
          return item.classList.contains("message-user")
            ? b.right > a.left - 8
            : a.right > b.left - 8;
        },
      ),
    };
  });
  expect(bounds).toEqual({
    documentOverflow: false,
    scrollOverflow: false,
    clipped: [],
    overlaps: false,
  });
}

for (const width of [320, 390]) {
  test(`${width}px 气泡字号与留白舒适，长链接代码和原生功能完整`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 844 });
    await seedChat(page);
    const metrics: {
      size: string;
      font: number;
      line: number;
      padding: number[];
    }[] = [];
    for (const size of ["compact", "standard", "comfortable"] as const) {
      await page.evaluate(async (layoutSize) => {
        const path = "/src/stores/workspace.ts";
        const { useWorkspaceStore } = await import(/* @vite-ignore */ path);
        await useWorkspaceStore().setSettings({
          layoutSize,
          bubbleStyle: "combined",
        });
      }, size);
      await expect(page.locator("html")).toHaveAttribute(
        "data-layout-size",
        size,
      );
      const values = await page
        .locator(".message-content")
        .first()
        .evaluate((element) => {
          const style = getComputedStyle(element);
          return {
            font: parseFloat(style.fontSize),
            line: parseFloat(style.lineHeight),
            padding: [
              style.paddingTop,
              style.paddingRight,
              style.paddingBottom,
              style.paddingLeft,
            ].map(parseFloat),
          };
        });
      expect(values.font).toBeGreaterThanOrEqual(14);
      expect(values.line / values.font).toBeCloseTo(1.45, 2);
      expect(values.padding[0]).toBeGreaterThanOrEqual(6);
      expect(values.padding[0]).toBeLessThanOrEqual(10);
      expect(values.padding[1]).toBeGreaterThanOrEqual(8);
      expect(values.padding[1]).toBeLessThanOrEqual(12);
      metrics.push({ size, ...values });
      await checkBounds(page);
      await page.locator(".messages-scroll").evaluate((element) => {
        element.scrollTop = 0;
      });
      await page.screenshot({
        path: `artifacts/chat-bubble-layout/${width}-${size}-top.png`,
        animations: "disabled",
      });
      await page.locator(".messages-scroll").evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await page.screenshot({
        path: `artifacts/chat-bubble-layout/${width}-${size}-bottom.png`,
        animations: "disabled",
      });
    }
    expect(metrics[0]!.font).toBeLessThan(metrics[1]!.font);
    expect(metrics[1]!.font).toBe(16);
    expect(metrics[1]!.font).toBeLessThan(metrics[2]!.font);
    await test.info().attach(`${width}px-computed-spacing`, {
      body: JSON.stringify(metrics, null, 2),
      contentType: "application/json",
    });
    const firstBubble = page.locator("#message-bubble-0 .message-content");
    const sentBubble = page.locator("#message-bubble-1 .message-content");
    const prose = page.locator("#message-bubble-2 .message-surface--combined");
    const quote = page.locator("#message-bubble-3 .message-surface--combined");
    const mixed = page.locator("#message-bubble-5 .message-surface--combined");
    const split = page.locator("#message-bubble-7 .message-content");
    await expect(sentBubble).toHaveText("刚到家。看到晚霞了。");
    await expect(sentBubble).toHaveCSS(
      "background-color",
      "rgb(255, 255, 255)",
    );
    await expect(sentBubble).toHaveCSS("color", "rgb(36, 36, 36)");
    await expect(quote).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(prose).toHaveCount(1);
    await expect(prose).toContainText("只要在一起，平常的小事也会很开心。");
    await expect(quote.locator(".message-reply strong")).toHaveText("星星");
    await expect(quote.locator(".message-reply p")).toHaveText(
      "下次一起慢慢走回家吧。",
    );
    await expect(mixed.locator(".message-content")).toHaveText(
      "送你一片晴朗的天空。",
    );
    await expect(mixed.getByRole("button", { name: "预览图片" })).toBeVisible();
    await expect(split).toHaveText(["好呀。", "明天见！"]);
    const [shortBox, proseBox, threadBox, firstSplitBox, secondSplitBox] =
      await Promise.all([
        firstBubble.boundingBox(),
        prose.boundingBox(),
        page.locator(".message-thread").boundingBox(),
        split.first().boundingBox(),
        split.last().boundingBox(),
      ]);
    expect(shortBox!.width).toBeLessThan(proseBox!.width / 2);
    expect(proseBox!.width).toBeLessThanOrEqual(threadBox!.width * 0.77);
    expect(firstSplitBox!.x).toBeCloseTo(secondSplitBox!.x, 0);
    const splitGap =
      secondSplitBox!.y - firstSplitBox!.y - firstSplitBox!.height;
    expect(splitGap).toBeGreaterThan(0);
    expect(splitGap).toBeLessThanOrEqual(12);
    const code = page.locator(".message-content pre");
    await code.scrollIntoViewIfNeeded();
    expect(
      await code.evaluate(
        (element) => element.scrollWidth > element.clientWidth,
      ),
    ).toBe(true);
    const tools = page.locator(".agent-tool-activity");
    await tools.locator("summary").click();
    await expect(tools).toHaveAttribute("open", "");
    await expect(
      tools.getByText("查看当前时间", { exact: true }),
    ).toBeVisible();
    await checkBounds(page);
    const photo = page.getByRole("button", { name: "预览图片", exact: true });
    await photo.scrollIntoViewIfNeeded();
    await expect(photo).toBeVisible();
    expect(
      await photo.evaluate(
        (element: HTMLImageElement) =>
          element.complete && element.naturalWidth > 0,
      ),
    ).toBe(true);
    await page.locator("#message-bubble-0 .message-body").focus();
    await page.keyboard.press("Shift+F10");
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    const pet = page.locator(".conversation-pet");
    await expect(pet).toBeVisible();
    const petBox = await pet.boundingBox();
    const stageBox = await page
      .locator(".conversation-message-area")
      .boundingBox();
    expect(petBox!.x).toBeGreaterThanOrEqual(stageBox!.x);
    expect(petBox!.x + petBox!.width).toBeLessThanOrEqual(
      stageBox!.x + stageBox!.width,
    );
    await page.evaluate(() => {
      document.documentElement.dataset.theme = "dark";
    });
    await page.locator(".messages-scroll").evaluate(async (element) => {
      element.scrollTop = element.scrollHeight;
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });
    await page.screenshot({
      path: `artifacts/chat-bubble-layout/${width}-dark.png`,
      animations: "disabled",
    });
    await checkBounds(page);
    await page.setViewportSize({ width, height: 520 });
    const input = page.getByRole("textbox", { name: "聊天消息" });
    await expect(input).toBeVisible();
    await input.fill("你好，我正在输入中文");
    await input.dispatchEvent("compositionstart");
    await input.dispatchEvent("keydown", {
      key: "Enter",
      code: "Enter",
      isComposing: true,
    });
    await expect(input).toHaveValue("你好，我正在输入中文");
    await expect(page.locator("article.message")).toHaveCount(8);
    await input.dispatchEvent("compositionend");
    await page.evaluate(() =>
      window.dispatchEvent(new Event("stellatalk:keyboard")),
    );
    await expect(page.locator("#message-bubble-7")).toBeInViewport();
    const composer = await page.locator(".composer-area").boundingBox();
    expect(composer!.y + composer!.height).toBeLessThanOrEqual(521);
    await checkBounds(page);
    expect(
      await page
        .locator(".messages-scroll")
        .evaluate((element) => element.scrollHeight > element.clientHeight),
    ).toBe(true);
  });
}

test("外观切换经典气泡与长文合并，刷新后保留选择", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await seedChat(page);
  const longReply = page.locator("#message-bubble-2");
  const bubbles = longReply.locator(".message-content");
  await expect(bubbles).toHaveCount(4);
  const lineSpacing = await bubbles.first().evaluate((element) => {
    const style = getComputedStyle(element);
    return parseFloat(style.lineHeight) / parseFloat(style.fontSize);
  });
  expect(lineSpacing).toBeCloseTo(1.65, 2);

  await page.goto("/settings/data?section=appearance");
  const classic = page.getByRole("radio", { name: "经典气泡", exact: true });
  const combined = page.getByRole("radio", { name: "长文合并", exact: true });
  const preview = page.locator(".appearance-message.companion");
  await expect(classic).toBeChecked();
  await expect(preview).toHaveCount(2);
  await combined.check();
  await expect(preview).toHaveCount(1);
  await page.reload();
  await expect(combined).toBeChecked();
  await expect(preview).toHaveCount(1);

  await page.goto("/chats/bubble-chat");
  await expect(bubbles).toHaveCount(1);
  await expect(longReply.locator(".message-surface--combined")).toHaveCount(1);
  await expect(bubbles.locator("p")).toHaveCount(2);
  await checkBounds(page);
});
