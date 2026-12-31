import { expect, test, type Page } from "@playwright/test";
import type { Message } from "../../src/data/models";
import { mockWorkspaceAccount } from "./workspace-account";

async function openChat(page: Page, historyCount = 30, group = false) {
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/chats");
  await expect(page.locator(".profile-entry h1").first()).toBeVisible();
  await page.evaluate(
    async ({ historyCount, group }) => {
      const dbPath = "/src/data/db/index.ts",
        storePath = "/src/stores/workspace.ts",
        credentialPath = "/src/core/security/credentials.ts";
      const { db } = await import(/* @vite-ignore */ dbPath);
      const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
      const { credentials } = await import(/* @vite-ignore */ credentialPath);
      const now = Date.now() - (historyCount + 30) * 1000;
      await db.ai_connections.put({
        id: "scroll-connection",
        providerType: "openai",
        displayName: "滚动测试",
        baseUrl: "https://scroll-e2e.example.test/v1",
        apiKeyRef: "scroll-test-key",
        defaultModel: "scroll-model",
        enabled: true,
        requestTimeoutMs: 120000,
        maxRetries: 0,
        createdAt: now,
        updatedAt: now,
      });
      await credentials.set("scroll-test-key", "sk-local-scroll-test-not-real");
      await db.personas.put({
        id: "scroll-persona",
        name: "星星",
        avatar: "星",
        description: "",
        systemPrompt: "",
        connectionId: "scroll-connection",
        model: "scroll-model",
        temperature: 0.7,
        maxOutputTokens: 1024,
        memoryEnabled: false,
        agent: {
          enabled: false,
          explicitlyDisabled: true,
          tools: [],
          maxToolCalls: 1,
        },
        createdAt: now,
        updatedAt: now,
      });
      if (group) {
        await db.spaces.put({
          id: "scroll-space",
          name: "星星的群聊",
          description: "",
          icon: "群",
          color: "#657b83",
          groupPrompt: "",
          turnPolicy: "round_robin",
          maxRounds: 1,
          maxCalls: 1,
          createdAt: now,
          updatedAt: now,
        });
        await db.space_members.put({
          spaceId: "scroll-space",
          personaId: "scroll-persona",
          sortOrder: 0,
          isModerator: true,
        });
      }
      await db.conversations.put({
        id: "scroll-chat",
        title: "星星",
        ...(group
          ? { kind: "group", spaceId: "scroll-space" }
          : { kind: "private", personaId: "scroll-persona" }),
        createdAt: now,
        lastMessageAt: now + (historyCount - 1) * 1000,
      });
      await db.messages.bulkPut(
        Array.from({ length: historyCount }, (_, index) => ({
          id: `scroll-history-${index}`,
          conversationId: "scroll-chat",
          senderType: index % 2 ? "user" : "assistant",
          senderPersonaId: index % 2 ? undefined : "scroll-persona",
          content: `历史消息 ${index}，慢慢来，给自己留一点时间。`,
          status: "sent",
          createdAt: now + index * 1000,
        })),
      );
      await useWorkspaceStore().setSettings({
        layoutSize: "compact",
        replySpeed: "fast",
      });
      await useWorkspaceStore().refresh();
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (!url.includes("scroll-e2e.example.test"))
          return originalFetch(input, init);
        Reflect.set(window, "scrollReplyStarted", true);
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          async start(controller) {
            await new Promise<void>((resolve) =>
              Reflect.set(window, "releaseScrollReply", resolve),
            );
            for (const content of [
              "慢慢来，",
              "我们可以一起",
              "把每一件小事做好。",
              "\n\n今天也有",
              "值得期待的小事。",
              "\n\n记得给自己",
              "留一点休息的时间。",
            ]) {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] })}\n\n`,
                ),
              );
              await new Promise((resolve) => setTimeout(resolve, 100));
            }
            controller.enqueue(
              encoder.encode(
                'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
              ),
            );
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        });
      };
    },
    { historyCount, group },
  );
  await page.locator('.recent-main[href="/chats/scroll-chat"]').click();
  await expect(page.locator("article.message")).toHaveCount(
    Math.min(historyCount, 50),
  );
  await expect(
    page.locator(`#message-scroll-history-${historyCount - 1}`),
  ).toBeInViewport();
}

async function beginReply(page: Page) {
  const idle = await page
    .locator(".conversation-header")
    .evaluate((element) => ({
      header: element.getBoundingClientRect().height,
      title: element.querySelector("h1")!.getBoundingClientRect().top,
    }));
  await page
    .getByRole("textbox", { name: "聊天消息", exact: true })
    .fill("今天也请慢慢说给我听。");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(
    page.locator(".message-user .message-content").last(),
  ).toHaveText("今天也请慢慢说给我听。");
  await expect(page.locator(".conversation-typing")).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "scrollReplyStarted")))
    .toBe(true);
  await expect(page.locator(".conversation-typing")).toBeVisible();
  const waiting = await page
    .locator(".conversation-header")
    .evaluate((element) => ({
      header: element.getBoundingClientRect().height,
      title: element.querySelector("h1")!.getBoundingClientRect().top,
    }));
  expect(waiting).toEqual(idle);
}

test("从主页反复进入会话，图片延迟加载和输入区变高后仍完整显示最新消息", async ({
  page,
}) => {
  await openChat(page);
  await page.getByRole("link", { name: "返回聊天列表", exact: true }).click();
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts";
    const repositoryPath = "/src/data/repositories/index.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const { repository } = await import(/* @vite-ignore */ repositoryPath);
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = 240;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#dbd4f0";
    context.fillRect(0, 0, 240, 240);
    const blob = await new Promise<Blob>((resolve) =>
      canvas.toBlob((value) => resolve(value!), "image/png"),
    );
    await db.media.put({
      id: "scroll-late-media",
      blob,
      mimeType: blob.type,
      size: blob.size,
      name: "表情.png",
      createdAt: Date.now(),
    });
    await db.messages.update("scroll-history-27", {
      content: "",
      attachments: [
        {
          id: "scroll-late-media",
          kind: "image",
          name: "表情.png",
          mimeType: blob.type,
          size: blob.size,
        },
      ],
    });
    await db.messages.update("scroll-history-29", {
      senderType: "assistant",
      senderPersonaId: "scroll-persona",
      content: "不过你这眼神，是嫌我催你睡觉催得烦？",
    });
    const getMedia = repository.getMedia.bind(repository);
    repository.getMedia = async (id: string) => {
      if (id === "scroll-late-media")
        await Reflect.get(window, "pendingScrollMedia");
      return getMedia(id);
    };
  });
  const scroll = page.locator(".messages-scroll");
  const distance = () =>
    scroll.evaluate(
      (element) =>
        element.scrollHeight - element.clientHeight - element.scrollTop,
    );
  for (let entry = 0; entry < 3; entry++) {
    await page.evaluate(() =>
      Reflect.set(
        window,
        "pendingScrollMedia",
        new Promise<void>((resolve) =>
          Reflect.set(window, "releaseScrollMedia", resolve),
        ),
      ),
    );
    await page.locator('.recent-main[href="/chats/scroll-chat"]').click();
    await expect(page.locator("article.message")).toHaveCount(30);
    await expect.poll(distance).toBeLessThanOrEqual(2);
    await page.evaluate(() => Reflect.get(window, "releaseScrollMedia")());
    await expect(page.locator("#message-scroll-history-27 img")).toBeVisible();
    await expect.poll(distance).toBeLessThanOrEqual(2);
    const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
    await input.fill("下一条草稿\n再写一行\n还有一行");
    await expect.poll(distance).toBeLessThanOrEqual(2);
    const last = await page.locator("#message-scroll-history-29").boundingBox();
    const frame = await scroll.boundingBox();
    const composer = await page.locator(".composer-area").boundingBox();
    expect(last!.y + last!.height).toBeLessThanOrEqual(
      frame!.y + frame!.height,
    );
    expect(last!.y + last!.height).toBeLessThanOrEqual(composer!.y);
    if (entry === 2)
      await page.screenshot({
        path: "artifacts/chat-scroll-stability/latest-message-after-reentry-393.png",
      });
    await scroll.dispatchEvent("wheel", { deltaY: -240 });
    const readingTop = await scroll.evaluate((element) => {
      element.scrollTop -= 240;
      return element.scrollTop;
    });
    await input.fill("短草稿");
    await expect
      .poll(() => scroll.evaluate((element) => element.scrollTop))
      .toBe(readingTop);
    await page.getByRole("link", { name: "返回聊天列表", exact: true }).click();
  }
});

test("等待与完成不改变标题高度，逐段回复合并为连续底部跟随", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await openChat(page);
  await beginReply(page);
  await page.evaluate(() => {
    const frames: { top: number; header: number; typing: boolean }[] = [];
    Reflect.set(window, "scrollStabilityFrames", frames);
    Reflect.set(window, "recordScrollStability", true);
    function record() {
      frames.push({
        top: document.querySelector(".messages-scroll")!.scrollTop,
        header: document
          .querySelector(".conversation-header")!
          .getBoundingClientRect().height,
        typing: !!document.querySelector(".conversation-typing"),
      });
      if (Reflect.get(window, "recordScrollStability"))
        requestAnimationFrame(record);
    }
    requestAnimationFrame(record);
    Reflect.get(window, "releaseScrollReply")();
  });
  await expect(page.locator(".message-assistant").last()).toContainText(
    "留一点休息的时间。",
  );
  await expect(page.locator(".conversation-typing")).toHaveCount(0);
  await expect
    .poll(() =>
      page
        .locator(".messages-scroll")
        .evaluate((element) =>
          Math.abs(
            element.scrollHeight - element.clientHeight - element.scrollTop,
          ),
        ),
    )
    .toBeLessThanOrEqual(2);
  const result = await page.evaluate(() => {
    Reflect.set(window, "recordScrollStability", false);
    const frames = Reflect.get(window, "scrollStabilityFrames") as {
      top: number;
      header: number;
      typing: boolean;
    }[];
    const deltas = frames
      .slice(1)
      .map((frame, index) => frame.top - frames[index]!.top);
    return {
      headerShift:
        Math.max(...frames.map((frame) => frame.header)) -
        Math.min(...frames.map((frame) => frame.header)),
      maxStep: Math.max(...deltas),
      reverseStep: Math.min(...deltas),
      movingFrames: deltas.filter((delta) => delta > 0.1).length,
      typingRestarts: frames.filter(
        (frame, index) =>
          index > 0 && frame.typing && !frames[index - 1]!.typing,
      ).length,
    };
  });
  expect(result.headerShift).toBeLessThan(1);
  expect(result.maxStep).toBeLessThan(65);
  expect(result.reverseStep).toBeGreaterThan(-1);
  expect(result.movingFrames).toBeGreaterThan(8);
  expect(result.typingRestarts).toBe(0);
  await test.info().attach("stream-scroll-metrics", {
    body: JSON.stringify(result),
    contentType: "application/json",
  });
  await page.screenshot({
    path: "artifacts/chat-scroll-stability/stream-complete-393.png",
    animations: "disabled",
  });
});

test("选表情保留面板和草稿，点聊天空白处才收起面板或键盘", async ({ page }) => {
  await openChat(page);
  const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
  await input.fill("下一条草稿");
  await page.getByRole("button", { name: "打开表情包", exact: true }).click();
  const panel = page.getByRole("region", { name: "表情面板", exact: true });
  await expect(panel).toBeVisible();
  await panel.locator("[data-sticker-id]").first().click();
  await expect(panel).toBeVisible();
  const draft = await input.inputValue();
  expect(draft).toContain("下一条草稿");
  expect(draft.length).toBeGreaterThan("下一条草稿".length);
  const latest = page.locator("#message-scroll-history-29");
  const messageNode = await latest.evaluate((element) => {
    Reflect.set(window, "panelDismissLastMessage", element);
    return element.id;
  });
  await page
    .locator(".conversation-message-area")
    .click({ position: { x: 2, y: 2 } });
  await expect(panel).toHaveCount(0);
  await expect(page).toHaveURL(/\/chats\/scroll-chat$/);
  await expect(input).toHaveValue(draft);
  await expect(input).not.toBeFocused();
  expect(
    await page
      .locator(`#${messageNode}`)
      .evaluate(
        (element) => element === Reflect.get(window, "panelDismissLastMessage"),
      ),
  ).toBe(true);
  await input.focus();
  await expect(input).toBeFocused();
  await page
    .locator(".conversation-message-area")
    .click({ position: { x: 2, y: 2 } });
  await expect(input).not.toBeFocused();
  await expect(input).toHaveValue(draft);
});

test("等待时向上查看历史后，回复及分段出现均不抢回底部", async ({ page }) => {
  test.setTimeout(60_000);
  await openChat(page);
  await beginReply(page);
  const scroll = page.locator(".messages-scroll");
  await scroll.dispatchEvent("wheel", { deltaY: -250 });
  const top = await scroll.evaluate((element) => {
    element.scrollTop -= 250;
    return element.scrollTop;
  });
  await expect
    .poll(() => scroll.evaluate((element) => element.scrollTop))
    .toBe(top);
  await page.evaluate(() => Reflect.get(window, "releaseScrollReply")());
  await expect(page.locator(".message-assistant").last()).toContainText(
    "留一点休息的时间。",
  );
  await expect(page.locator(".conversation-typing")).toHaveCount(0);
  expect(await scroll.evaluate((element) => element.scrollTop)).toBeCloseTo(
    top,
    0,
  );
  await page.screenshot({
    path: "artifacts/chat-scroll-stability/reading-history-393.png",
    animations: "disabled",
  });
});

test.describe("手机触控发送", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("群聊完成或跳过当前回复时消息区高度保持不变", async ({ page }) => {
    await openChat(page, 30, true);
    await page.setViewportSize({ width: 320, height: 460 });
    await expect(page.locator(".group-strip")).toBeHidden();
    const messageArea = page.locator(".conversation-message-area");
    const height = () =>
      messageArea.evaluate((element) => element.getBoundingClientRect().height);
    const skip = page.getByRole("button", { name: "跳过当前", exact: true });
    await expect(skip).toBeHidden();
    const idleHeight = await height();

    const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
    const send = page.getByRole("button", { name: "发送消息", exact: true });
    async function startGroupReply(prompt: string) {
      await page.evaluate(() =>
        Reflect.deleteProperty(window, "scrollReplyStarted"),
      );
      await input.fill(prompt);
      await send.tap();
      await expect
        .poll(() =>
          page.evaluate(() => Reflect.get(window, "scrollReplyStarted")),
        )
        .toBe(true);
      await expect(skip).toBeVisible();
      expect(Math.abs((await height()) - idleHeight)).toBeLessThanOrEqual(1);
    }

    await startGroupReply("请回答第一轮。");
    await page.evaluate(() => Reflect.get(window, "releaseScrollReply")());
    await expect(
      page.locator(".message-assistant.message-sent").filter({
        hasText: "慢慢来，我们可以一起把每一件小事做好。",
      }),
    ).toHaveCount(1);
    await expect(skip).toBeHidden();
    expect(Math.abs((await height()) - idleHeight)).toBeLessThanOrEqual(1);

    await startGroupReply("请回答第二轮。");
    await skip.tap();
    await expect(skip).toBeHidden();
    expect(Math.abs((await height()) - idleHeight)).toBeLessThanOrEqual(1);
  });

  test("发送多行消息时旧气泡不回弹，加载历史按钮不会带动列表", async ({
    page,
  }) => {
    await openChat(page, 60);
    const older = page.getByRole("button", { name: "加载更早的消息" });
    await expect(older).toBeEnabled();
    const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
    const draft = "发送第一行。\n第二行。\n第三行。\n第四行。\n最后一行。";
    await input.fill(draft);
    const latest = page.locator("#message-scroll-history-59");
    const scroll = page.locator(".messages-scroll");
    const distance = () =>
      scroll.evaluate(
        (element) =>
          element.scrollHeight - element.clientHeight - element.scrollTop,
      );
    await expect.poll(distance).toBeLessThanOrEqual(2);
    await latest.evaluate(async (element) => {
      const path = "/src/data/repositories/index.ts";
      const { repository } = await import(/* @vite-ignore */ path);
      const save = repository.saveMessage.bind(repository);
      const canSave = new Promise<void>((resolve) =>
        Reflect.set(window, "allowScrollPromptSave", resolve),
      );
      repository.saveMessage = async (message: Message) => {
        if (message.senderType === "user") await canSave;
        return save(message);
      };
      const positions = [element.getBoundingClientRect().top];
      Reflect.set(window, "sendScrollPositions", positions);
      const sample = () => {
        positions.push(element.getBoundingClientRect().top);
        if (Reflect.get(window, "sendScrollPositions"))
          requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await page.getByRole("button", { name: "发送消息", exact: true }).tap();
    await expect(input).toHaveValue("");
    await page.evaluate(async () => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      Reflect.get(window, "allowScrollPromptSave")();
    });
    await expect(
      page.locator(".message-user .message-content").last(),
    ).toContainText("最后一行。");
    await expect(older).toBeVisible();
    await expect(older).toBeDisabled();
    await expect.poll(distance).toBeLessThanOrEqual(2);
    const maxDownwardStep = await page.evaluate(() => {
      const positions: number[] = Reflect.get(window, "sendScrollPositions");
      Reflect.deleteProperty(window, "sendScrollPositions");
      return Math.max(
        ...positions.slice(1).map((top, i) => top - positions[i]!),
      );
    });
    expect(maxDownwardStep).toBeLessThanOrEqual(2);
    await expect
      .poll(() =>
        page.evaluate(() => Reflect.get(window, "scrollReplyStarted")),
      )
      .toBe(true);
    await page.evaluate(() => Reflect.get(window, "releaseScrollReply")());
    await expect(older).toBeEnabled();
  });

  test("键盘收起时表情面板只占键盘让出的空间", async ({ page }) => {
    await openChat(page);
    const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
    await input.fill("切换表情时保留草稿");
    await page.setViewportSize({ width: 393, height: 520 });
    const area = page.locator(".conversation-message-area");
    await expect(page.locator("#message-scroll-history-29")).toBeInViewport();
    const before = await area.evaluate((element) => {
      document.documentElement.dataset.keyboard = "open";
      return element.clientHeight;
    });
    await page.getByRole("button", { name: "打开表情包", exact: true }).tap();
    const panel = page.locator(".sticker-panel");
    await expect(panel).toHaveClass(/sticker-panel-opening/);
    expect(await area.evaluate((element) => element.clientHeight)).toBe(before);
    const frames = await area.evaluate(async (element) => {
      const root = document.documentElement;
      const heights: number[] = [];
      // Some devices report keyboard dismissal before reaching full height.
      for (const height of [520, 610, 700, 852]) {
        root.style.setProperty("--app-height", height + "px");
        root.dataset.keyboard = height === 520 ? "open" : "closed";
        window.dispatchEvent(
          new CustomEvent("stellatalk:keyboard", {
            detail: { height, open: height === 520 },
          }),
        );
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve()),
        );
        heights.push(element.clientHeight);
      }
      return heights;
    });
    expect(frames.slice(0, -1)).toEqual([before, before, before]);
    await expect(panel).not.toHaveClass(/sticker-panel-opening/);
    await expect(page.getByRole("region", { name: "表情面板" })).toBeVisible();
    const settled = await area.evaluate((element) => element.clientHeight);
    expect(frames.at(-1)).toBeLessThanOrEqual(settled + 1);
    await expect(input).not.toBeFocused();
    await expect(input).toHaveValue("切换表情时保留草稿");
    await expect(page.locator("#message-scroll-history-29")).toBeInViewport();
  });

  test("从表情面板切到键盘时聊天区不先展开，保留焦点和草稿", async ({
    page,
  }) => {
    await openChat(page);
    const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
    await input.fill("表情面板切换时的草稿");
    await page.getByRole("button", { name: "打开表情包", exact: true }).tap();
    const panel = page.getByRole("region", { name: "表情面板", exact: true });
    await expect(panel).toBeVisible();
    const layout = await input.evaluate(async (element) => {
      const area = document.querySelector(".conversation-message-area")!;
      const height = () => area.getBoundingClientRect().height;
      const painted = () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      const root = document.documentElement;
      const viewport = Math.min(
        innerHeight,
        visualViewport?.height || innerHeight,
      );
      const before = height();
      (element as HTMLTextAreaElement).focus();
      for (
        let frame = 0;
        document.querySelector(".sticker-panel") && frame < 8;
        frame++
      )
        await painted();
      const beforeKeyboard = height();
      const frames: number[] = [];
      for (const shrink of [100, 200, 330]) {
        const next = viewport - shrink;
        root.style.setProperty("--app-height", `${next}px`);
        window.dispatchEvent(
          new CustomEvent("stellatalk:keyboard", {
            detail: { height: next, open: true },
          }),
        );
        await painted();
        frames.push(height());
      }
      return { before, beforeKeyboard, frames };
    });
    expect(layout.beforeKeyboard).toBeCloseTo(layout.before, 0);
    expect(Math.max(...layout.frames)).toBeLessThanOrEqual(layout.before + 1);
    await expect(panel).toHaveCount(0);
    await expect(page.locator(".sticker-keyboard-spacer")).toHaveCount(0);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("表情面板切换时的草稿");
    await expect(page.locator("#message-scroll-history-29")).toBeInViewport();
  });

  test("点发送保持输入焦点，回复完成后仍保留下一条草稿", async ({ page }) => {
    await openChat(page);
    await page.setViewportSize({ width: 393, height: 520 });
    const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
    await input.tap();
    await input.fill("发送后继续输入。");
    await input.evaluate((element) => {
      Reflect.set(window, "composerBlurCount", 0);
      element.addEventListener("blur", () =>
        Reflect.set(
          window,
          "composerBlurCount",
          Number(Reflect.get(window, "composerBlurCount")) + 1,
        ),
      );
    });
    await page.getByRole("button", { name: "发送消息", exact: true }).tap();
    await expect
      .poll(() =>
        page.evaluate(() => Reflect.get(window, "scrollReplyStarted")),
      )
      .toBe(true);
    await expect(input).toBeFocused();
    await input.fill("下一条还没有发出去。");
    await page.evaluate(() => Reflect.get(window, "releaseScrollReply")());
    await expect(page.locator(".message-assistant").last()).toContainText(
      "留一点休息的时间。",
    );
    await expect(page.locator(".conversation-typing")).toHaveCount(0);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("下一条还没有发出去。");
    expect(
      await page.evaluate(() => Reflect.get(window, "composerBlurCount")),
    ).toBe(0);
    await page.screenshot({
      path: "artifacts/chat-scroll-stability/touch-send-keeps-focus-393.png",
      animations: "disabled",
    });
  });

  test("键盘已主动收起时点发送和回复完成均不会重新聚焦", async ({ page }) => {
    await openChat(page);
    const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
    await input.fill("收起键盘后发送。");
    await page.locator(".message-assistant .message-body").last().tap();
    await expect(input).not.toBeFocused();
    await page.getByRole("button", { name: "发送消息", exact: true }).tap();
    await expect
      .poll(() =>
        page.evaluate(() => Reflect.get(window, "scrollReplyStarted")),
      )
      .toBe(true);
    await expect(input).not.toBeFocused();
    await page.evaluate(() => Reflect.get(window, "releaseScrollReply")());
    await expect(page.locator(".message-assistant").last()).toContainText(
      "留一点休息的时间。",
    );
    await expect(page.locator(".conversation-typing")).toHaveCount(0);
    await expect(input).not.toBeFocused();
  });

  test("中文组合和 Shift+Enter 保持输入，Enter 发送继续保留焦点", async ({
    page,
  }) => {
    await openChat(page);
    await page.evaluate(async () => {
      const path = "/src/stores/workspace.ts";
      const { useWorkspaceStore } = await import(/* @vite-ignore */ path);
      await useWorkspaceStore().setSettings({ enterToSend: true });
    });
    const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
    await input.tap();
    await input.fill("中文输入不能误发");
    await input.dispatchEvent("compositionstart");
    await input.dispatchEvent("keydown", {
      key: "Enter",
      code: "Enter",
      isComposing: true,
      keyCode: 229,
    });
    await expect(page.locator("article.message")).toHaveCount(30);
    await expect(input).toHaveValue("中文输入不能误发");
    await input.dispatchEvent("compositionend");
    await input.press("Shift+Enter");
    await expect(page.locator("article.message")).toHaveCount(30);
    await expect(input).toHaveValue("中文输入不能误发\n");
    await input.press("Enter");
    await expect
      .poll(() =>
        page.evaluate(() => Reflect.get(window, "scrollReplyStarted")),
      )
      .toBe(true);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");
    await page.evaluate(() => Reflect.get(window, "releaseScrollReply")());
  });
});
