import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

for (const [width, theme] of [
  [390, "light"],
  [320, "dark"],
] as const) {
  test(`${width}px ${theme}: MCP图片与JSON表情成为真实聊天附件，刷新后可预览`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await mockWorkspaceAccount(page);
    await page.setViewportSize({ width, height: 844 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    let photo = "",
      sticker = "";
    const calls: string[] = [];
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    await page.route("**/api/v1/me/agent/mcp/**", async (route) => {
      if (route.request().method() === "OPTIONS")
        return route.fulfill({ status: 204, headers });
      const path = new URL(route.request().url()).pathname;
      calls.push(path);
      if (path.endsWith("/servers"))
        return route.fulfill({
          headers,
          json: {
            data: [
              {
                id: "media-test",
                name: "图片与表情",
                url: "https://mcp.example.test",
                enabled: true,
                hasToken: false,
              },
            ],
          },
        });
      if (path.endsWith("/test"))
        return route.fulfill({
          headers,
          json: {
            data: [
              {
                serverId: "media-test",
                serverName: "图片与表情",
                name: "get_images",
                description: "提供图片和表情",
                inputSchema: { type: "object" },
                annotations: { readOnlyHint: true },
              },
            ],
          },
        });
      if (path.endsWith("/call"))
        return route.fulfill({
          headers,
          json: {
            data: {
              content: [
                { type: "image", mimeType: "image/png", data: photo },
                {
                  type: "text",
                  text: JSON.stringify({
                    stickerUrl: "https://images.example.test/smile.png",
                  }),
                },
              ],
              isError: false,
            },
          },
        });
      if (path.endsWith("/media")) {
        expect(route.request().postDataJSON()).toEqual({
          url: "https://images.example.test/smile.png",
        });
        return route.fulfill({
          headers,
          json: { data: { mimeType: "image/png", data: sticker } },
        });
      }
      return route.fulfill({ status: 404, headers, json: {} });
    });
    const modelRequests: {
      messages: { role: string; content: string }[];
      tools?: { function: { name: string } }[];
    }[] = [];
    await page.route("https://model-media.example/**", async (route) => {
      if (route.request().method() === "OPTIONS")
        return route.fulfill({ status: 204, headers });
      const body = route.request().postDataJSON();
      modelRequests.push(body);
      const message =
        modelRequests.length === 1
          ? {
              content: "",
              tool_calls: [
                {
                  id: "image-call",
                  type: "function",
                  function: {
                    name: body.tools[0].function.name,
                    arguments: "{}",
                  },
                },
              ],
            }
          : { content: "送你一片蓝天，还有一个开心的表情。" };
      return route.fulfill({
        headers,
        json: {
          choices: [
            {
              message,
              finish_reason: modelRequests.length === 1 ? "tool_calls" : "stop",
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 12 },
        },
      });
    });
    await page.goto("/chats", { waitUntil: "domcontentloaded" });
    await expect(page.locator(".profile-entry h1")).toBeVisible();
    ({ photo, sticker } = await page.evaluate(() => {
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
      context.fillStyle = "#405a75";
      context.font = "18px sans-serif";
      context.fillText("A little blue sky", 90, 145);
      const photo = canvas.toDataURL("image/png").split(",")[1]!;
      canvas.width = 128;
      canvas.height = 128;
      context.fillStyle = "#f4dc9b";
      context.beginPath();
      context.arc(64, 64, 58, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = "#5b4b36";
      context.beginPath();
      context.arc(45, 52, 5, 0, Math.PI * 2);
      context.arc(83, 52, 5, 0, Math.PI * 2);
      context.fill();
      context.strokeStyle = "#5b4b36";
      context.lineWidth = 5;
      context.beginPath();
      context.arc(64, 64, 30, 0.25, Math.PI - 0.25);
      context.stroke();
      return { photo, sticker: canvas.toDataURL("image/png").split(",")[1]! };
    }));
    await page.evaluate(async (theme) => {
      const repoPath = "/src/data/repositories/index.ts",
        credentialPath = "/src/core/security/credentials.ts",
        storePath = "/src/stores/workspace.ts";
      const { repository } = await import(/* @vite-ignore */ repoPath);
      const { credentials } = await import(/* @vite-ignore */ credentialPath);
      const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
      const now = Date.now();
      await repository.saveConnection({
        id: "media-model",
        providerType: "openai",
        displayName: "测试模型",
        baseUrl: "https://model-media.example/v1",
        apiKeyRef: "media-test-key",
        defaultModel: "test-model",
        enabled: true,
        requestTimeoutMs: 60_000,
        maxRetries: 0,
        createdAt: now,
        updatedAt: now,
      });
      await credentials.set("media-test-key", "synthetic-local-test-key");
      await repository.savePersona({
        id: "mcp-media-persona",
        name: "图片伙伴",
        avatar: "图",
        description: "",
        systemPrompt: "自然聊天。",
        connectionId: "media-model",
        model: "test-model",
        temperature: 0.7,
        maxOutputTokens: 1024,
        memoryEnabled: true,
        createdAt: now,
        updatedAt: now,
        agent: { enabled: true, tools: ["mcp:media-test"], maxToolCalls: 3 },
      });
      await repository.createConversation({
        id: "mcp-media-chat",
        kind: "private",
        title: "图片伙伴",
        personaId: "mcp-media-persona",
        createdAt: now,
        lastMessageAt: now,
      });
      await useWorkspaceStore().setSettings({ theme });
      history.pushState({}, "", "/chats/mcp-media-chat");
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, theme);
    await page
      .getByRole("textbox", { name: "消息" })
      .fill("给我一张图片和一个开心表情");
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    const answer = page.locator(".message-assistant.message-sent");
    await expect(answer).toHaveCount(1);
    await expect(answer.locator(".message-media img")).toHaveCount(2);
    for (const picture of await answer.locator(".message-media img").all())
      expect(
        await picture.evaluate(
          (element: HTMLImageElement) =>
            element.complete && element.naturalWidth > 0,
        ),
      ).toBe(true);
    const saved = await page.evaluate(async () => {
      const dbPath = "/src/data/db/index.ts";
      const { db } = await import(/* @vite-ignore */ dbPath);
      const values = await db.messages
        .where("conversationId")
        .equals("mcp-media-chat")
        .toArray();
      return {
        attachments: values.find(
          (message: { senderType: string }) =>
            message.senderType === "assistant",
        )?.attachments,
        media: await db.media.count(),
      };
    });
    expect(
      saved.attachments.map((attachment: { kind: string }) => attachment.kind),
    ).toEqual(["image", "sticker"]);
    expect(saved.media).toBe(2);
    expect(JSON.stringify(modelRequests[1])).not.toContain(photo);
    expect(JSON.stringify(modelRequests[1])).not.toContain(sticker);
    expect(calls.filter((path) => path.endsWith("/media"))).toHaveLength(1);
    await mkdir("artifacts/mcp-chat-media", { recursive: true });
    await page.screenshot({
      path: `artifacts/mcp-chat-media/${theme}-${width}.png`,
      fullPage: true,
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(answer.locator(".message-media img")).toHaveCount(2);
    await answer.locator(".message-media img").first().click();
    await expect(
      page.getByRole("dialog", { name: "图片预览", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "关闭图片预览", exact: true })
      .click();
    expect(errors).toEqual([]);
  });
}
