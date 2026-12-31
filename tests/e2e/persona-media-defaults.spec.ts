import { expect, test } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test("390px: 旧伙伴默认可发专属图片与GIF，调用静默且刷新后附件保留", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "*",
  };
  const modelRequests: {
    tools?: { function: { name: string } }[];
    messages: { role: string; content: unknown }[];
  }[] = [];
  let releaseReply!: () => void;
  const replyGate = new Promise<void>((resolve) => {
    releaseReply = resolve;
  });
  await page.route("https://model-persona-media.example/**", async (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    modelRequests.push(route.request().postDataJSON());
    const first = modelRequests.length === 1;
    if (!first) await replyGate;
    return route.fulfill({
      headers,
      json: {
        choices: [
          {
            message: first
              ? {
                  content: "",
                  tool_calls: [
                    {
                      id: "own-media-call",
                      type: "function",
                      function: {
                        name: "send_media",
                        arguments: JSON.stringify({
                          media_ids: ["own-photo", "own-sticker"],
                        }),
                      },
                    },
                  ],
                }
              : { content: "送你一片蓝天，还有一个开心表情。\n[Image #1]\n[表情；未提供可供模型查看的表情内容]" },
            finish_reason: first ? "tool_calls" : "stop",
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 12 },
      },
    });
  });
  await page.goto("/chats", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".profile-entry h1")).toBeVisible();
  const media = await page.evaluate(async () => {
    const repoPath = "/src/data/repositories/index.ts";
    const credentialPath = "/src/core/security/credentials.ts";
    const dbPath = "/src/data/db/index.ts";
    const { repository } = await import(/* @vite-ignore */ repoPath);
    const { credentials } = await import(/* @vite-ignore */ credentialPath);
    const { db } = await import(/* @vite-ignore */ dbPath);
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 180;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#b8d4ed";
    context.fillRect(0, 0, 320, 180);
    context.fillStyle = "#f5f9ff";
    context.beginPath();
    context.ellipse(145, 75, 70, 25, 0, 0, Math.PI * 2);
    context.fill();
    const photo = canvas.toDataURL("image/png");
    const sticker =
      "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    const now = Date.now();
    await repository.saveConnection({
      id: "persona-media-model",
      providerType: "openai",
      displayName: "测试模型",
      baseUrl: "https://model-persona-media.example/v1",
      apiKeyRef: "persona-media-test-key",
      defaultModel: "test-model",
      enabled: true,
      requestTimeoutMs: 60_000,
      maxRetries: 0,
      createdAt: now,
      updatedAt: now,
    });
    await credentials.set("persona-media-test-key", "synthetic-local-test-key");
    // Write an old record directly so save-time normalization cannot mask the fallback.
    await db.personas.put({
      id: "legacy-media-persona",
      name: "图片伙伴",
      avatar: "图",
      description: "",
      systemPrompt: "自然聊天。",
      connectionId: "persona-media-model",
      model: "test-model",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: true,
      createdAt: now,
      updatedAt: now,
      agent: { enabled: true, tools: ["read_memory"], maxToolCalls: 3 },
      mediaLibrary: [
        {
          id: "own-photo",
          kind: "image",
          name: "蓝天",
          url: photo,
          createdAt: now,
        },
        {
          id: "own-sticker",
          kind: "sticker",
          name: "开心",
          url: sticker,
          createdAt: now,
        },
      ],
    });
    await repository.createConversation({
      id: "legacy-media-chat",
      kind: "private",
      title: "图片伙伴",
      personaId: "legacy-media-persona",
      createdAt: now,
      lastMessageAt: now,
    });
    history.pushState({}, "", "/chats/legacy-media-chat");
    window.dispatchEvent(new PopStateEvent("popstate"));
    return { photo, sticker };
  });
  await page.getByRole("textbox", { name: "消息" }).fill("给我图片和开心表情");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  try {
    await expect.poll(() => modelRequests.length).toBe(2);
    expect(modelRequests[0]!.tools?.map((tool) => tool.function.name)).toEqual([
      "send_media",
      "read_memory",
    ]);
    await expect(page.locator(".generation-bar")).toContainText("正在回复");
    await expect(page.locator(".agent-tool-activity")).toHaveCount(0);
    await expect(page.locator(".generation-bar")).not.toContainText(
      "发送图片或表情",
    );
  } finally {
    releaseReply();
  }
  const answer = page.locator(".message-assistant.message-sent");
  await expect(answer).toHaveCount(1);
  await expect(answer.locator(".message-media img")).toHaveCount(2);
  await expect(answer).not.toContainText("[Image #1]");
  await expect(answer).not.toContainText("未提供可供模型查看");
  await expect(answer).toContainText("送你一片蓝天，还有一个开心表情。");
  await expect(answer.locator(".agent-tool-activity")).toHaveCount(0);
  await expect(answer).not.toContainText("已使用工具");
  await expect(answer).not.toContainText("发送图片或表情");
  const readSaved = () =>
    page.evaluate(async () => {
      const dbPath = "/src/data/db/index.ts";
      const { db } = await import(/* @vite-ignore */ dbPath);
      const messages = await db.messages
        .where("conversationId")
        .equals("legacy-media-chat")
        .toArray();
      const message = messages.find(
        (item: { senderType: string }) => item.senderType === "assistant",
      );
      return {
        attachments: message?.attachments,
        executions: message?.toolExecutions,
        mediaCount: await db.media.count(),
      };
    });
  const saved = await readSaved();
  expect(
    saved.attachments.map((item: { kind: string; mimeType: string }) => [
      item.kind,
      item.mimeType,
    ]),
  ).toEqual([
    ["image", "image/png"],
    ["sticker", "image/gif"],
  ]);
  expect(saved.executions).toEqual([
    expect.objectContaining({ name: "send_media", status: "success" }),
  ]);
  expect(saved.mediaCount).toBe(2);
  expect(JSON.stringify(modelRequests)).not.toContain(
    media.photo.split(",")[1],
  );
  expect(JSON.stringify(modelRequests)).not.toContain(
    media.sticker.split(",")[1],
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(answer.locator(".message-media img")).toHaveCount(2);
  await expect(answer).not.toContainText("[Image #1]");
  await expect(answer).not.toContainText("未提供可供模型查看");
  await expect(answer.locator(".agent-tool-activity")).toHaveCount(0);
  expect(await readSaved()).toEqual(saved);
  for (const picture of await answer.locator(".message-media img").all()) {
    await expect
      .poll(() =>
        picture.evaluate(
          (element: HTMLImageElement) =>
            element.complete && element.naturalWidth > 0,
        ),
      )
      .toBe(true);
  }
  await answer.locator(".media-item.sticker img").click();
  await expect(
    page.getByRole("dialog", { name: "图片预览", exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
