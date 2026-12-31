import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test("已有伙伴无需配置扩展即可读取网页，并将读取失败交回模型如实回答", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "*",
  };
  const webRequests: string[] = [];
  await page.route("**/api/v1/me/agent/webpage", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    expect(request.method()).toBe("POST");
    expect(request.headers().authorization).toBe(
      "Bearer local-workspace-ui-test",
    );
    const { url } = request.postDataJSON() as { url: string };
    webRequests.push(url);
    if (url.endsWith("/unavailable"))
      return route.fulfill({
        status: 502,
        headers,
        json: {
          error: {
            code: "WEBPAGE_ACCESS_DENIED",
            safeMessage:
              "目标网站拒绝公开读取（HTTP 403），要求人机验证，尚未获取正文。可以粘贴网页正文继续。",
          },
        },
      });
    return route.fulfill({
      headers,
      json: {
        data: {
          url,
          title: "会话里的轻量智能体",
          content:
            "本文介绍轻量智能体：在会话内按需调用工具读取网页，结合页面内容回答。",
          truncated: false,
        },
      },
    });
  });
  type ModelRequest = {
    tools?: { function: { name: string } }[];
    messages: { role: string; content: string }[];
  };
  const modelRequests: ModelRequest[] = [];
  await page.route("https://web-agent-model.example/**", async (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    const body = route.request().postDataJSON() as ModelRequest;
    modelRequests.push(body);
    const last = body.messages.at(-1)!;
    const reading = last.role !== "tool";
    const unavailable = last.content.includes("unavailable");
    const delta = reading
      ? {
          tool_calls: [
            {
              index: 0,
              id: `read-${modelRequests.length}`,
              type: "function",
              function: {
                name: "read_webpage",
                arguments: JSON.stringify({
                  url: `https://article.example/${unavailable ? "unavailable" : "agent"}`,
                }),
              },
            },
          ],
        }
      : {
          content: last.content.includes("error")
            ? "该网站要求人机验证（HTTP 403），我尚未获取正文。可以将网页正文粘贴给我继续。"
            : "这篇文章介绍了一个轻量智能体。可以在会话内按需读取网页。",
        };
    return route.fulfill({
      headers,
      contentType: "text/event-stream",
      body:
        [
          { choices: [{ delta, finish_reason: null }] },
          {
            choices: [
              { delta: {}, finish_reason: reading ? "tool_calls" : "stop" },
            ],
          },
        ]
          .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
          .join("") + "data: [DONE]\n\n",
    });
  });
  await page.goto("/chats");
  await expect(page.locator(".profile-entry")).toBeVisible({ timeout: 60_000 });
  await page.evaluate(async () => {
    const databasePath = "/src/data/db/index.ts";
    const keyPath = "/src/core/security/credentials.ts";
    const storePath = "/src/stores/workspace.ts";
    const { db } = await import(/* @vite-ignore */ databasePath);
    const { credentials } = await import(/* @vite-ignore */ keyPath);
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    await credentials.set("web-agent-key", "synthetic-model-key");
    await db.ai_connections.put({
      id: "web-agent-connection",
      providerType: "openai",
      displayName: "测试模型",
      baseUrl: "https://web-agent-model.example/v1",
      apiKeyRef: "web-agent-key",
      defaultModel: "tool-model",
      enabled: true,
      requestTimeoutMs: 30_000,
      maxRetries: 0,
      createdAt: 1,
      updatedAt: 1,
    });
    // Older saved companions have no agent settings at all.
    await db.personas.put({
      id: "web-agent-persona",
      name: "灵感",
      avatar: "灵",
      description: "",
      systemPrompt: "自然地交流。",
      connectionId: "web-agent-connection",
      model: "tool-model",
      temperature: 0.7,
      maxOutputTokens: 2048,
      memoryEnabled: true,
      createdAt: 1,
      updatedAt: 1,
    });
    await db.conversations.put({
      id: "web-agent-chat",
      kind: "private",
      personaId: "web-agent-persona",
      title: "灵感",
      createdAt: 1,
      lastMessageAt: 1,
    });
    await useWorkspaceStore().refresh();
    history.pushState({}, "", "/chats/web-agent-chat");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  const input = page.getByLabel("聊天消息", { exact: true });
  await input.fill("帮我读一下 https://article.example/agent 并概括内容。");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const first = page.locator(".message-assistant").first();
  await expect(first).toContainText("可以在会话内按需读取网页");
  expect(webRequests).toEqual(["https://article.example/agent"]);
  expect(modelRequests).toHaveLength(2);
  expect(modelRequests[0]!.tools?.map((tool) => tool.function.name)).toContain(
    "read_webpage",
  );
  expect(modelRequests[1]!.messages.at(-1)?.role).toBe("tool");
  expect(modelRequests[1]!.messages.at(-1)?.content).toContain(
    "会话内按需调用工具",
  );
  await expect(first.locator(".message-content")).toHaveCount(2);
  const activity = first.locator(".agent-tool-activity");
  await activity.locator(":scope > summary").click();
  await expect(activity).toContainText("已完成");
  await expect(
    activity.getByRole("button", { name: "确认执行", exact: true }),
  ).toHaveCount(0);
  await mkdir("artifacts/agent-ui", { recursive: true });
  await page.screenshot({ path: "artifacts/agent-ui/webpage-mobile.png" });

  await input.fill("再读一下 https://article.example/unavailable");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const second = page.locator(".message-assistant").last();
  await expect(second).toContainText("该网站要求人机验证");
  await expect(second).toContainText("尚未获取正文");
  expect(webRequests).toEqual([
    "https://article.example/agent",
    "https://article.example/unavailable",
  ]);
  expect(modelRequests).toHaveLength(4);
  expect(modelRequests[3]!.messages.at(-1)?.content).toContain("error");
  expect(modelRequests[3]!.messages.at(-1)?.content).toContain("HTTP 403");
  expect(modelRequests[3]!.messages.at(-1)?.content).toContain("人机验证");
  expect(modelRequests[3]!.messages.at(-1)?.content).not.toContain(
    '"content":',
  );
  await expect(second.locator(".agent-tool-activity")).toHaveCount(0);
  await page.screenshot({
    path: "artifacts/agent-ui/webpage-access-denied-mobile.png",
  });
  const saved = await page.evaluate(async () => {
    const path = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ path);
    return (
      await db.messages
        .where("conversationId")
        .equals("web-agent-chat")
        .sortBy("createdAt")
    ).filter(
      (message: { senderType: string }) => message.senderType === "assistant",
    );
  });
  expect(
    saved.map(
      (message: { toolExecutions: { status: string }[] }) =>
        message.toolExecutions[0]!.status,
    ),
  ).toEqual(["success", "error"]);
  expect(errors).toEqual([]);
});
