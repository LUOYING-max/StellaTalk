import { mkdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test.setTimeout(120_000);

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const image = {
  name: "queue.png",
  mimeType: "image/png",
  buffer: Buffer.from(PNG, "base64"),
};
const chatModules = new WeakMap<Page, string>();

async function openQueueChat(page: Page) {
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/src/core/network/chat.ts")
      chatModules.set(page, request.url());
  });
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/chats", {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await expect(page.locator(".profile-entry h1")).toBeVisible({
    timeout: 60_000,
  });
  await page.evaluate(async () => {
    const repoPath = "/src/data/repositories/index.ts",
      credentialPath = "/src/core/security/credentials.ts";
    const { repository } = await import(/* @vite-ignore */ repoPath);
    const { credentials } = await import(/* @vite-ignore */ credentialPath);
    const now = Date.now();
    await repository.saveConnection({
      id: "queue-e2e-connection",
      providerType: "openai",
      displayName: "队列浏览器测试",
      baseUrl: "https://queue-e2e.example.test/v1",
      apiKeyRef: "queue-e2e-key",
      defaultModel: "queue-model",
      enabled: true,
      supportsImages: true,
      requestTimeoutMs: 120000,
      maxRetries: 0,
      createdAt: now,
      updatedAt: now,
    });
    await credentials.set("queue-e2e-key", "sk-local-queue-test-not-real");
    const persona = {
      id: "queue-e2e-persona",
      name: "队列伙伴",
      avatar: "星",
      description: "",
      systemPrompt: "简洁回复",
      connectionId: "queue-e2e-connection",
      model: "queue-model",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: false,
      createdAt: now,
      updatedAt: now,
    };
    await repository.savePersona(persona);
    await repository.savePersona({
      ...persona,
      id: "queue-e2e-persona-b",
      name: "另一个伙伴",
    });
    for (const id of ["a", "b"])
      await repository.createConversation({
        id: `queue-e2e-${id}`,
        kind: "private",
        title: `队列会话${id}`,
        personaId: id === "a" ? "queue-e2e-persona" : "queue-e2e-persona-b",
        createdAt: now,
        lastMessageAt: now,
      });
    window.dispatchEvent(new Event("stellatalk:changed"));
  });
  await page.locator('a[href="/chats/queue-e2e-a"]').last().click();
  await expect(page).toHaveURL(/\/chats\/queue-e2e-a$/, {
    timeout: 60_000,
  });
  await expect(
    page.getByRole("textbox", { name: "聊天消息", exact: true }),
  ).toBeVisible({ timeout: 60_000 });
}

async function delayedProvider(page: Page, firstContent?: string) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const bodies: { messages: { role: string; content: unknown }[] }[] = [];
  await page.route("https://queue-e2e.example.test/**", async (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    const index = bodies.push(route.request().postDataJSON());
    if (index === 1) await gate;
    await route
      .fulfill({
        status: 200,
        headers,
        contentType: "text/event-stream",
        body: `data: ${JSON.stringify({ choices: [{ delta: { content: index === 1 && firstContent ? firstContent : `第${index}轮回复` }, finish_reason: null }] })}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`,
      })
      .catch(() => undefined);
  });
  return { bodies, release };
}

async function waitForReplyBatch(page: Page) {
  await expect(
    page.getByRole("button", { name: "立即回复", exact: true }),
  ).toHaveCount(0);
  await page.waitForTimeout(2_100);
}

async function pauseQueueClock(page: Page) {
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
}

async function stopQueue(page: Page) {
  // Capture the request outside the page because its fake clock replaces performance.
  const moduleUrl = chatModules.get(page);
  if (!moduleUrl) throw new Error("The mounted chat runtime was not loaded.");
  return page.evaluate(async (path) => {
    const { stopGeneration, isConversationPending } = await import(
      /* @vite-ignore */ path
    );
    const pending = isConversationPending("queue-e2e-a");
    stopGeneration("queue-e2e-a");
    return pending;
  }, moduleUrl);
}

test("连续五条短句分别保存，静默两秒后只请求一次并统一回复", async ({
  page,
}, testInfo) => {
  await page.clock.install();
  const provider = await delayedProvider(page);
  try {
    await openQueueChat(page);
    await pauseQueueClock(page);
    const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
    const send = page.getByRole("button", { name: "发送消息", exact: true });
    const fragments = ["我。", "喜。", "欢。", "你。", "呀。"];
    for (const [index, fragment] of fragments.entries()) {
      await input.fill(fragment);
      await send.click();
      await expect(page.locator(".message-user")).toHaveCount(index + 1);
      await expect(input).toHaveValue("");
      expect(provider.bodies).toHaveLength(0);
    }
    await expect(page.locator('.generation-bar[role="status"]')).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "立即回复", exact: true }),
    ).toHaveCount(0);
    await page.clock.runFor(1_990);
    expect(provider.bodies).toHaveLength(0);
    await page.clock.runFor(20);
    await expect.poll(() => provider.bodies.length).toBe(1);
    expect(
      provider.bodies[0]!.messages.filter(
        (message) => message.role === "user",
      ).map((message) => message.content),
    ).toEqual(fragments);
    provider.release();
    await expect(page.locator(".message-assistant")).toHaveCount(1);
    await page.clock.runFor(2_000);
    await expect(
      page.locator(".message-assistant .message-content"),
    ).toHaveText("第1轮回复");
    await expect(page.locator(".message-user")).toHaveCount(5);
    await expect(page.locator('.generation-bar[role="status"]')).toHaveCount(0);
    await page.clock.runFor(8_100);
    expect(provider.bodies).toHaveLength(1);
    await page.screenshot({
      path: testInfo.outputPath("five-fragments-one-reply.png"),
    });
  } finally {
    provider.release();
  }
});

test("继续输入延长等待，自动回复只处理已发消息并保留未发送草稿", async ({
  page,
}, testInfo) => {
  await page.clock.install();
  const provider = await delayedProvider(page);
  try {
    await openQueueChat(page);
    await pauseQueueClock(page);
    const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
    await input.fill("已经发送的问题");
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    await expect(page.locator(".message-user")).toHaveCount(1);
    await expect(page.locator('.generation-bar[role="status"]')).toHaveCount(0);
    await page.clock.runFor(1_500);
    await input.fill("还在输入但尚未发送的补充");
    await page.clock.runFor(1_000);
    expect(provider.bodies).toHaveLength(0);
    await expect(page.locator('.generation-bar[role="status"]')).toHaveCount(0);
    provider.release();
    await page.clock.runFor(1_100);
    await expect.poll(() => provider.bodies.length).toBe(1);
    expect(
      provider.bodies[0]!.messages.filter(
        (message) => message.role === "user",
      ).map((message) => message.content),
    ).toEqual(["已经发送的问题"]);
    await expect(page.locator(".message-assistant")).toHaveCount(1);
    await page.clock.runFor(2_000);
    await expect(
      page.locator(".message-assistant .message-content"),
    ).toHaveText("第1轮回复");
    await expect(input).toHaveValue("还在输入但尚未发送的补充");
    await expect(page.locator('.generation-bar[role="status"]')).toHaveCount(0);
    await page.clock.runFor(8_100);
    expect(provider.bodies).toHaveLength(1);
    await page.screenshot({
      path: testInfo.outputPath("typing-extends-immediate-keeps-draft.png"),
    });
  } finally {
    provider.release();
  }
});

test("补充等待期间停止取消计时，保留消息和草稿且之后可重新发送", async ({
  page,
}, testInfo) => {
  await page.clock.install();
  const provider = await delayedProvider(page);
  try {
    await openQueueChat(page);
    await pauseQueueClock(page);
    const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
    const send = page.getByRole("button", { name: "发送消息", exact: true });
    for (const text of ["已发第一段", "已发第二段"]) {
      await input.fill(text);
      await send.click();
    }
    await expect(page.locator(".message-user")).toHaveCount(2);
    await expect(page.locator('.generation-bar[role="status"]')).toHaveCount(0);
    await input.fill("停止后还保留的草稿");
    expect(await stopQueue(page)).toBe(true);
    await expect(page.locator('.generation-bar[role="status"]')).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "立即回复", exact: true }),
    ).toHaveCount(0);
    await page.clock.runFor(8_100);
    expect(provider.bodies).toHaveLength(0);
    await expect(input).toHaveValue("停止后还保留的草稿");
    await expect(page.locator(".message-user")).toHaveCount(2);
    // Clock assertions are complete; let database/UI cleanup run normally for the next send.
    await page.clock.resume();
    provider.release();
    await send.click();
    await expect(page.locator(".message-user")).toHaveCount(3);
    await waitForReplyBatch(page);
    await expect(
      page.locator(".message-assistant .message-content"),
    ).toHaveText("第1轮回复");
    expect(provider.bodies).toHaveLength(1);
    await expect(page.locator('.generation-bar[role="status"]')).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath("waiting-stopped-next-send.png"),
    });
  } finally {
    provider.release();
  }
});

test("排队图文切换其他会话后继续完成，返回可见且不覆盖其他会话草稿", async ({
  page,
}, testInfo) => {
  const provider = await delayedProvider(page);
  try {
    await openQueueChat(page);
    const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
    const send = page.getByRole("button", { name: "发送消息", exact: true });
    await input.fill("第一轮问题");
    await send.click();
    await waitForReplyBatch(page);
    await expect.poll(() => provider.bodies.length).toBe(1);
    await page.getByLabel("选择聊天图片", { exact: true }).setInputFiles(image);
    await input.fill("第二轮看图片");
    await expect(send).toBeEnabled();
    await send.click();
    await expect(page.locator(".message-user")).toHaveCount(2);
    await expect(page.getByLabel("待发送附件", { exact: true })).toHaveCount(0);
    await input.fill("第二轮的补充说明");
    await send.click();
    await expect(page.locator(".message-user")).toHaveCount(3);
    expect(provider.bodies).toHaveLength(1);
    await page.getByRole("link", { name: "返回聊天列表", exact: true }).click();
    await page.locator('a[href="/chats/queue-e2e-b"]').last().click();
    await input.fill("另一个会话的草稿");
    provider.release();
    await expect.poll(() => provider.bodies.length).toBe(2);
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const path = performance
            .getEntriesByType("resource")
            .map((entry) => entry.name)
            .filter(
              (name) => new URL(name).pathname === "/src/core/network/chat.ts",
            )
            .at(-1)!;
          const { chatRuntime } = await import(/* @vite-ignore */ path);
          return Object.keys(chatRuntime.active).length;
        }),
      )
      .toBe(0);
    await expect(input).toHaveValue("另一个会话的草稿");
    await expect(page.locator(".message-user, .message-assistant")).toHaveCount(
      0,
    );
    await page.getByRole("link", { name: "返回聊天列表", exact: true }).click();
    await page.locator('a[href="/chats/queue-e2e-a"]').last().click();
    await expect(page.locator(".message-user")).toHaveCount(3);
    await expect(
      page.locator(".message-assistant .message-content"),
    ).toHaveText(["第1轮回复", "第2轮回复"]);
    await expect(page.locator(".message-user .message-media img")).toHaveCount(
      1,
    );
    expect(
      provider.bodies[1]!.messages.filter(
        (message) => message.role === "user" || message.role === "assistant",
      ).map((message) => message.content),
    ).toEqual([
      "第一轮问题",
      "第1轮回复",
      expect.arrayContaining([
        expect.objectContaining({
          type: "text",
          text: expect.stringContaining("第二轮看图片"),
        }),
        expect.objectContaining({ type: "image_url" }),
      ]),
      "第二轮的补充说明",
    ]);
    await page.screenshot({
      path: testInfo.outputPath("queue-after-route-return.png"),
    });
  } finally {
    provider.release();
  }
});

test("失败释放排队状态，重试原问题时新消息仍可排队且不会重复或串轮次", async ({
  page,
}, testInfo) => {
  const bodies: { messages: { role: string; content: string }[] }[] = [];
  let release!: () => void;
  const retryGate = new Promise<void>((resolve) => (release = resolve));
  await page.route("https://queue-e2e.example.test/**", async (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    const index = bodies.push(route.request().postDataJSON());
    if (index === 1) {
      await route.fulfill({ status: 401, headers, body: "{}" });
      return;
    }
    if (index === 2) await retryGate;
    await route.fulfill({
      status: 200,
      headers,
      contentType: "text/event-stream",
      body: `data: ${JSON.stringify({ choices: [{ delta: { content: `成功回复${index}` }, finish_reason: null }] })}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`,
    });
  });
  try {
    await openQueueChat(page);
    const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
    const send = page.getByRole("button", { name: "发送消息", exact: true });
    await input.fill("原问题只保存一次");
    await send.click();
    await waitForReplyBatch(page);
    await expect(page.locator('.reply-failure[role="alert"]')).toContainText(
      "回复失败",
    );
    await expect(page.locator('.generation-bar[role="status"]')).toHaveCount(0);
    await expect(page.locator(".message-user")).toHaveCount(1);
    await page.screenshot({
      path: testInfo.outputPath("failure-retry-ready.png"),
    });
    await input.fill("重试期间的新问题");
    await page
      .getByRole("button", { name: "重试失败消息", exact: true })
      .click();
    await expect.poll(() => bodies.length).toBe(2);
    await expect(
      page.locator('.conversation-typing[role="status"]'),
    ).toContainText("对方正在输入");
    await expect(send).toBeEnabled();
    await expect(input).toHaveValue("重试期间的新问题");
    await send.click();
    await expect(page.locator(".message-user")).toHaveCount(2);
    await expect(
      page.locator('.conversation-typing[role="status"]'),
    ).toContainText("对方正在输入");
    await input.fill("下一条草稿");
    await page.screenshot({
      path: testInfo.outputPath("failure-retry-queued.png"),
    });
    expect(bodies).toHaveLength(2);
    release();
    await expect.poll(() => bodies.length).toBe(3);
    await expect(page.locator('.generation-bar[role="status"]')).toHaveCount(0);
    await expect(page.locator('.reply-failure[role="alert"]')).toHaveCount(0);
    await expect(page.locator(".message-user")).toHaveCount(2);
    await expect(page.locator(".message-assistant")).toHaveCount(2);
    await expect(input).toHaveValue("下一条草稿");
    await expect(
      page.getByRole("button", { name: "停止生成", exact: true }),
    ).toHaveCount(0);
    const dialogue = (index: number) =>
      bodies[index]!.messages.filter(
        (message) => message.role === "user" || message.role === "assistant",
      ).map((message) => message.content);
    expect(dialogue(1)).toEqual(["原问题只保存一次"]);
    expect(dialogue(2)).toEqual([
      "原问题只保存一次",
      "成功回复2",
      "重试期间的新问题",
    ]);
    await page.screenshot({
      path: testInfo.outputPath("failure-retry-next-send.png"),
    });
  } finally {
    release();
  }
});

test("停止取消当前和排队回复，保留下一条草稿与图片并可再次发送", async ({
  page,
}, testInfo) => {
  const provider = await delayedProvider(page);
  try {
    await openQueueChat(page);
    const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
    const send = page.getByRole("button", { name: "发送消息", exact: true });
    await input.fill("等待中的第一轮");
    await send.click();
    await waitForReplyBatch(page);
    await expect.poll(() => provider.bodies.length).toBe(1);
    await input.fill("已经保存的第二轮");
    await send.click();
    await expect(page.locator(".message-user")).toHaveCount(2);
    await input.fill("停止后保留的下一条");
    await page.getByLabel("选择聊天图片", { exact: true }).setInputFiles(image);
    await expect(page.getByLabel("待发送附件", { exact: true })).toBeVisible();
    const wasPending = await stopQueue(page);
    expect(wasPending).toBe(true);
    await expect(page.locator('.generation-bar[role="status"]')).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "停止生成", exact: true }),
    ).toHaveCount(0);
    await expect(input).toHaveValue("停止后保留的下一条");
    await expect(page.getByLabel("待发送附件", { exact: true })).toBeVisible();
    expect(provider.bodies).toHaveLength(1);
    provider.release();
    await expect(send).toBeEnabled();
    await send.click();
    await expect(page.locator(".message-user")).toHaveCount(3);
    await waitForReplyBatch(page);
    await expect(
      page.locator(".message-assistant .message-content"),
    ).toHaveText("第2轮回复");
    await expect(page.getByLabel("待发送附件", { exact: true })).toHaveCount(0);
    await expect(
      page.locator(".message-failed, .composer-error[role='alert']"),
    ).toHaveCount(0);
    expect(provider.bodies).toHaveLength(2);
    await page.screenshot({
      path: testInfo.outputPath("queue-stopped-next-image-sent.png"),
    });
  } finally {
    provider.release();
  }
});

for (const width of [320, 390, 1280]) {
  test(`${width}px 真人停顿期间继续发送只进入下一批，顶部输入状态与速度设置可用`, async ({
    page,
  }) => {
    await page.clock.install();
    const sentences = [
      "先收到你的消息啦。",
      "我会慢慢把话说完。",
      "这轮先聊到这里。",
    ];
    const provider = await delayedProvider(page, sentences.join(""));
    try {
      await openQueueChat(page);
      await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 });
      await pauseQueueClock(page);
      const input = page.getByRole("textbox", {
        name: "聊天消息",
        exact: true,
      });
      const send = page.getByRole("button", { name: "发送消息", exact: true });
      await input.fill("先回答这一轮");
      await send.click();
      await expect(page.locator(".message-user")).toHaveCount(1);
      await expect(page.locator(".generation-bar")).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "立即回复", exact: true }),
      ).toHaveCount(0);
      await mkdir("artifacts/interface-cleanup", { recursive: true });
      await page.screenshot({
        path: `artifacts/interface-cleanup/chat-collect-${width}.png`,
      });
      await page.clock.runFor(2_100);
      await expect.poll(() => provider.bodies.length).toBe(1);
      provider.release();
      await expect(page.locator(".message-assistant")).toHaveCount(1);
      const first = page.locator(".message-assistant").first();
      await expect(page.locator(".conversation-typing")).toContainText(
        "对方正在输入",
      );
      await expect(page.locator('.generation-bar[role="status"]')).toHaveCount(
        0,
      );
      await expect(first.locator(".message-content")).toHaveCount(0);
      await page.clock.runFor(1_200);
      await expect(first.locator(".message-content")).toHaveText([
        sentences[0]!,
      ]);
      for (const text of ["停顿时补充一", "停顿时补充二"]) {
        await input.fill(text);
        await send.click();
      }
      await expect(page.locator(".message-user")).toHaveCount(3);
      await expect(input).toHaveValue("");
      await expect(send).toBeDisabled();
      await input.fill("下一条还没发送的草稿");
      await expect(send).toBeEnabled();
      expect(provider.bodies).toHaveLength(1);
      await expect(page.locator(".conversation-typing")).toHaveText(
        "对方正在输入…",
      );
      await page.clock.runFor(1_000);
      await expect(first.locator(".message-content")).toHaveText([
        sentences[0]!,
      ]);
      expect(provider.bodies).toHaveLength(1);
      expect(
        provider.bodies[0]!.messages.filter((item) => item.role === "user").map(
          (item) => item.content,
        ),
      ).toEqual(["先回答这一轮"]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: `artifacts/reply-pacing/${width}-typing.png`,
      });
      await page.clock.runFor(8_000);
      await expect(first.locator(".message-content")).toHaveText(sentences);
      await expect.poll(() => provider.bodies.length).toBe(2);
      await expect(page.locator(".message-assistant")).toHaveCount(2);
      await page.clock.runFor(2_000);
      await expect(
        page.locator(".message-assistant").last().locator(".message-content"),
      ).toHaveText("第2轮回复");
      await expect(page.locator(".conversation-typing")).toHaveCount(0);
      await expect(input).toHaveValue("下一条还没发送的草稿");
      await page.clock.runFor(10_000);
      expect(provider.bodies).toHaveLength(2);
      await page.clock.resume();
      await page.goto("/settings/data?section=chat");
      await expect(page.locator("#reply-speed")).toHaveValue("natural");
      await page.locator("#reply-speed").selectOption("slow");
      await expect
        .poll(() =>
          page.evaluate(async () => {
            const path = "/src/data/repositories/index.ts";
            const { repository } = await import(/* @vite-ignore */ path);
            return (await repository.getSettings()).replySpeed;
          }),
        )
        .toBe("slow");
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: `artifacts/reply-pacing/${width}-settings.png`,
      });
    } finally {
      provider.release();
    }
  });
}

test("气泡展示时切换会话释放播放等待，返回立即展示完整历史且不重复请求", async ({
  page,
}) => {
  await page.clock.install();
  const provider = await delayedProvider(
    page,
    "第一句话。第二句话。第三句话。",
  );
  try {
    await openQueueChat(page);
    await pauseQueueClock(page);
    const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
    await input.fill("这一轮离开后也完整保留");
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    await expect(page.locator(".message-user")).toHaveCount(1);
    await page.clock.runFor(2_100);
    provider.release();
    await expect(page.locator(".message-assistant")).toHaveCount(1);
    await page.clock.runFor(1_000);
    await expect(
      page.locator(".message-assistant .message-content"),
    ).toHaveCount(1);
    await page.locator('[aria-label="返回聊天列表"]').click();
    await page.locator('a[href="/chats/queue-e2e-b"]').last().click();
    await input.fill("另一个会话的草稿");
    await expect(page.locator(".conversation-typing")).toHaveCount(0);
    await page.clock.runFor(20_000);
    await page.clock.resume();
    await expect(input).toHaveValue("另一个会话的草稿");
    expect(provider.bodies).toHaveLength(1);
    await page.locator('[aria-label="返回聊天列表"]').click();
    await page.locator('a[href="/chats/queue-e2e-a"]').last().click();
    await expect(
      page.locator(".message-assistant .message-content"),
    ).toHaveText(["第一句话。", "第二句话。", "第三句话。"]);
    await expect(page.locator(".conversation-typing")).toHaveCount(0);
    expect(provider.bodies).toHaveLength(1);
  } finally {
    provider.release();
  }
});
