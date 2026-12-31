import { expect, test } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test("图文入库立即清理已发附件，静默回复期间可写下一条且AI失败不占位", async ({
  page,
}, testInfo) => {
  test.setTimeout(120000);
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 390, height: 844 });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let requests = 0;
  await page.route("https://quiet.example.test/**", async (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    requests++;
    if (requests === 1) {
      await gate;
      await route.fulfill({
        status: 200,
        headers,
        contentType: "text/event-stream",
        body: 'data: {"choices":[{"delta":{"content":"我已经看到图片了。"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      });
    } else
      await route.fulfill({
        status: 401,
        headers,
        body: '{"error":{"message":"test provider failure"}}',
      });
  });
  try {
    await page.goto("/chats", { waitUntil: "domcontentloaded" });
    await expect(page.locator(".profile-entry h1")).toBeVisible({
      timeout: 60000,
    });
    const png = await page.evaluate(async () => {
      const repoPath = "/src/data/repositories/index.ts";
      const credentialPath = "/src/core/security/credentials.ts";
      const { repository } = await import(/* @vite-ignore */ repoPath);
      const { credentials } = await import(/* @vite-ignore */ credentialPath);
      const now = Date.now();
      await repository.saveConnection({
        id: "quiet-connection",
        providerType: "openai",
        displayName: "静默测试",
        baseUrl: "https://quiet.example.test/v1",
        apiKeyRef: "quiet-key",
        defaultModel: "quiet-model",
        enabled: true,
        supportsImages: true,
        requestTimeoutMs: 120000,
        maxRetries: 0,
        createdAt: now,
        updatedAt: now,
      });
      await credentials.set("quiet-key", "sk-local-quiet-test-not-real");
      await repository.savePersona({
        id: "quiet-persona",
        name: "静默伙伴",
        avatar: "静",
        description: "",
        systemPrompt: "简洁回复",
        connectionId: "quiet-connection",
        model: "quiet-model",
        temperature: 0.7,
        maxOutputTokens: 1024,
        memoryEnabled: true,
        createdAt: now,
        updatedAt: now,
      });
      await repository.createConversation({
        id: "quiet-chat",
        kind: "private",
        title: "静默伙伴",
        personaId: "quiet-persona",
        createdAt: now,
        lastMessageAt: now,
      });
      window.dispatchEvent(new Event("stellatalk:changed"));
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 16;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#b8d0ca";
      context.fillRect(0, 0, 16, 16);
      return canvas.toDataURL("image/png").split(",")[1]!;
    });
    await page.locator('a[href="/chats/quiet-chat"]').last().click();
    const picture = {
      name: "quiet.png",
      mimeType: "image/png",
      buffer: Buffer.from(png, "base64"),
    };
    await page
      .getByLabel("选择聊天图片", { exact: true })
      .setInputFiles(picture);
    const input = page.getByRole("textbox", { name: "聊天消息", exact: true });
    const send = page.getByRole("button", { name: "发送消息", exact: true });
    await input.fill("第一张图");
    await send.click();
    await expect(page.locator(".message-user")).toHaveCount(1);
    await expect(page.getByLabel("待发送附件", { exact: true })).toHaveCount(0);
    await expect(input).toBeEnabled();
    await expect(send).toBeDisabled();
    await input.fill("下一条草稿");
    await page
      .getByLabel("选择聊天图片", { exact: true })
      .setInputFiles({ ...picture, name: "next.png" });
    await expect(page.getByLabel("待发送附件", { exact: true })).toBeVisible();
    for (const width of [320, 390, 1366]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(
        page.getByRole("button", { name: "停止生成", exact: true }),
      ).toHaveCount(0);
      expect(
        await page.locator(".composer").evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return {
            overflow: element.scrollWidth > element.clientWidth,
            buttonsFit: [
              ...element.querySelectorAll(".composer-send-actions button"),
            ].every((button) => {
              const child = button.getBoundingClientRect();
              return child.left >= bounds.left && child.right <= bounds.right;
            }),
          };
        }),
      ).toEqual({ overflow: false, buttonsFit: true });
      await expect(
        page.locator('.conversation-typing[role="status"]'),
      ).toContainText("对方正在输入");
      await expect(
        page.locator(".generating-dots, .message-streaming"),
      ).toHaveCount(0);
      await expect(input).toHaveValue("下一条草稿");
      await page.screenshot({
        path: testInfo.outputPath(`quiet-chat-${width}.png`),
      });
    }
    expect(requests).toBe(1);
    await expect(send).toBeEnabled();
    await send.click();
    await expect(page.locator(".message-user")).toHaveCount(2);
    await expect(page.getByLabel("待发送附件", { exact: true })).toHaveCount(0);
    await input.fill("第三条还在编辑");
    expect(requests).toBe(1);
    release();
    await expect(
      page.locator(".message-assistant .message-content"),
    ).toHaveText("我已经看到图片了。");
    await expect(send).toBeEnabled();
    await expect(input).toHaveValue("第三条还在编辑");
    await expect(page.locator(".message-user")).toHaveCount(2);
    await expect(
      page.getByRole("button", { name: "停止生成", exact: true }),
    ).toHaveCount(0);
    await expect(page.locator('.reply-failure[role="alert"]')).toContainText(
      "回复失败",
    );
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const failure = page.locator('.reply-failure[role="alert"]');
      await expect(failure.locator("span")).toHaveText(
        "回复失败。服务拒绝了凭据，请检查 Key 与模型访问权限。（HTTP 401）",
      );
      await expect(
        failure.getByRole("button", { name: "重试失败消息", exact: true }),
      ).toBeVisible();
      expect(
        await failure.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return (
            element.scrollWidth <= element.clientWidth &&
            bounds.left >= 0 &&
            bounds.right <= document.documentElement.clientWidth
          );
        }),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath(`quiet-chat-failure-${width}.png`),
      });
    }
    await expect(page.locator('.generation-bar[role="status"]')).toHaveCount(0);
    await expect(page.locator(".message-failed")).toHaveCount(0);
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const path = "/src/data/db/index.ts";
          const { db } = await import(/* @vite-ignore */ path);
          return (await db.messages.toArray()).filter(
            (message: { status: string }) => message.status === "failed",
          ).length;
        }),
      )
      .toBe(1);
    expect(requests).toBe(2);
  } finally {
    release();
  }
});
