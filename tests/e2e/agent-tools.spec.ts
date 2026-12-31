import { mkdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

async function visit(page: Page, path: string) {
  await page.evaluate((target) => {
    history.pushState({}, "", target);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
  await expect(page).toHaveURL(new RegExp(`${path}$`));
}
async function noHorizontalOverflow(page: Page) {
  const widths = await page.evaluate(() => ({
    viewport: innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect(widths.document).toBeLessThanOrEqual(widths.viewport + 1);
  expect(widths.body).toBeLessThanOrEqual(widths.viewport + 1);
}

test("手机工具服务配置、伙伴授权和真实工具执行记录", async ({ page }) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(15_000);
  page.setDefaultNavigationTimeout(60_000);
  await mkdir("artifacts/agent-ui", { recursive: true });
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const servers = new Map<
    string,
    {
      id: string;
      name: string;
      url: string;
      enabled: boolean;
      hasToken: boolean;
    }
  >();
  const saves: Record<string, unknown>[] = [];
  await page.route("**/api/v1/me/agent/mcp/**", async (route) => {
    const request = route.request();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (request.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    const path = new URL(request.url()).pathname.replace(
      "/api/v1/me/agent/mcp",
      "",
    );
    if (path === "/servers" && request.method() === "GET")
      return route.fulfill({ headers, json: { data: [...servers.values()] } });
    const id = path.split("/")[2]!;
    if (path.endsWith("/test")) {
      return route.fulfill({
        headers,
        json: {
          data: [
            {
              serverId: id,
              serverName: servers.get(id)?.name,
              name: "search_web",
              description: "搜索公开网页资料",
              inputSchema: {
                type: "object",
                properties: { query: { type: "string" } },
              },
              annotations: { readOnlyHint: true },
            },
          ],
        },
      });
    }
    if (request.method() === "PUT") {
      const body = request.postDataJSON();
      saves.push(body);
      const server = {
        id,
        name: body.name,
        url: body.url,
        enabled: body.enabled,
        hasToken: !!body.token || !!servers.get(id)?.hasToken,
      };
      servers.set(id, server);
      return route.fulfill({ headers, json: { data: server } });
    }
    return route.fulfill({ status: 404, headers, json: {} });
  });
  const modelRequests: { messages: { role: string; content: string }[] }[] = [];
  await page.route("https://agent-model.example/**", async (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    const body = route.request().postDataJSON();
    modelRequests.push(body);
    const chunks =
      modelRequests.length === 1 || modelRequests.length === 3
        ? [
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id:
                          modelRequests.length === 1
                            ? "call-memory"
                            : "call-reminder",
                        type: "function",
                        function: {
                          name:
                            modelRequests.length === 1
                              ? "read_memory"
                              : "create_reminder",
                          arguments:
                            modelRequests.length === 1
                              ? '{"query":"饮料"}'
                              : JSON.stringify({
                                  name: "喝水提醒",
                                  text: "喝一杯水",
                                  at: new Date(
                                    Date.now() + 3_600_000,
                                  ).toISOString(),
                                  timezone: "Asia/Shanghai",
                                }),
                        },
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            },
            { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
          ]
        : [
            {
              choices: [
                {
                  delta: {
                    content:
                      modelRequests.length === 2
                        ? "记得呀，你喜欢的饮料是茉莉花茶。"
                        : "好的，这次不创建提醒。",
                  },
                  finish_reason: null,
                },
              ],
            },
            { choices: [{ delta: {}, finish_reason: "stop" }] },
          ];
    return route.fulfill({
      headers,
      contentType: "text/event-stream",
      body:
        chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") +
        "data: [DONE]\n\n",
    });
  });

  await page.goto("/settings/agent-tools", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", { name: "MCP 商店", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "自定义添加", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("服务名称", { exact: true }).fill("资料搜索");
  await dialog
    .getByLabel("MCP 服务地址", { exact: true })
    .fill("https://mcp.example/search");
  await dialog
    .getByLabel("访问凭据", { exact: false })
    .fill("synthetic-browser-test-token");
  await dialog.getByRole("button", { name: "添加工具", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".tool-server")).toHaveCount(1);
  await page.getByRole("button", { name: "编辑资料搜索", exact: true }).click();
  dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("访问凭据", { exact: false })).toHaveValue("");
  await expect(dialog.getByLabel("访问凭据", { exact: false })).toHaveAttribute(
    "type",
    "password",
  );
  await dialog.getByRole("button", { name: "保存服务", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(saves).toHaveLength(2);
  expect(saves[1]).not.toHaveProperty("token");
  await page.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(page.locator(".discovered-tools")).toContainText(
    "连接成功 · 1 个工具",
  );
  await expect(page.locator(".discovered-tools")).toContainText("search_web");
  await noHorizontalOverflow(page);
  await page.screenshot({
    path: "artifacts/agent-ui/tools-mobile.png",
    fullPage: true,
  });

  await page.evaluate(async () => {
    const databasePath = "/src/data/db/index.ts";
    const credentialsPath = "/src/core/security/credentials.ts";
    const { db } = await import(/* @vite-ignore */ databasePath);
    const { credentials } = await import(/* @vite-ignore */ credentialsPath);
    await credentials.set("agent-browser-key", "synthetic-model-key");
    await db.ai_connections.put({
      id: "agent-browser-connection",
      providerType: "openai",
      displayName: "测试模型",
      baseUrl: "https://agent-model.example/v1",
      apiKeyRef: "agent-browser-key",
      defaultModel: "test-agent",
      enabled: true,
      requestTimeoutMs: 30_000,
      maxRetries: 0,
      createdAt: 1,
      updatedAt: 1,
    });
    await db.personas.put({
      id: "agent-browser-persona",
      name: "星星",
      avatar: "星",
      description: "一起查找和安排生活里的小事",
      systemPrompt: "简洁自然地回答，按需使用已开放工具。",
      memory: "喜欢的饮料：茉莉花茶。",
      connectionId: "agent-browser-connection",
      model: "test-agent",
      temperature: 0.7,
      maxOutputTokens: 2048,
      memoryEnabled: true,
      createdAt: 1,
      updatedAt: 1,
    });
    await db.conversations.put({
      id: "agent-browser-chat",
      kind: "private",
      personaId: "agent-browser-persona",
      title: "星星",
      createdAt: 1,
      lastMessageAt: 1,
    });
    window.dispatchEvent(new Event("stellatalk:changed"));
  });
  await visit(page, "/settings/personas");
  await page.getByRole("button", { name: "编辑星星", exact: true }).click();
  dialog = page.getByRole("dialog");
  await expect(
    dialog.getByLabel("启用伙伴能力", { exact: true }),
  ).toBeChecked();
  await expect(dialog.locator(".agent-capabilities")).not.toHaveAttribute(
    "open",
  );
  await dialog.locator(".agent-capabilities > summary").click();
  await expect(dialog.getByLabel(/读取网页/)).toBeChecked();
  await dialog.getByLabel(/查阅记忆/).check();
  await dialog.getByLabel(/创建提醒/).check();
  await dialog.locator(".mcp-options > summary").click();
  await dialog.getByLabel(/资料搜索/).check();
  await expect(
    dialog.getByLabel("每次回复最多使用工具次数", { exact: true }),
  ).toHaveValue("3");
  await dialog.locator(".agent-capabilities").scrollIntoViewIfNeeded();
  await noHorizontalOverflow(page);
  await page.screenshot({
    path: "artifacts/agent-ui/capabilities-mobile.png",
    fullPage: true,
  });
  await dialog.getByRole("button", { name: "保存伙伴", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("伙伴已保存", { exact: true })).toBeHidden({
    timeout: 15_000,
  });

  await visit(page, "/chats/agent-browser-chat");
  await page
    .getByLabel("聊天消息", { exact: true })
    .fill("帮我看看记忆里喜欢什么饮料？");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(
    page.locator(".message-assistant .message-content"),
  ).toContainText("茉莉花茶");
  expect(modelRequests).toHaveLength(2);
  expect(
    modelRequests[1]?.messages.some(
      (message) =>
        message.role === "tool" && message.content.includes("茉莉花茶"),
    ),
  ).toBe(true);
  const activity = page.locator(".message-assistant .agent-tool-activity");
  await expect(activity).toHaveCount(1);
  await expect(activity).not.toHaveAttribute("open");
  await activity.locator(":scope > summary").click();
  await expect(activity).toContainText("读取伙伴记忆");
  await expect(activity).toContainText("已完成");
  await expect(activity.locator(".tool-summary")).toContainText("茉莉花茶");
  await expect(
    activity.getByRole("button", { name: "确认执行", exact: true }),
  ).toHaveCount(0);
  await noHorizontalOverflow(page);
  await page.screenshot({
    path: "artifacts/agent-ui/tool-activity-mobile.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await noHorizontalOverflow(page);
  await page.screenshot({
    path: "artifacts/agent-ui/tool-activity-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByLabel("聊天消息", { exact: true })
    .fill("一小时后提醒我喝水，先让我确认一下。");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const confirmation = page
    .locator(".message-assistant .agent-tool-activity")
    .last();
  await expect(
    confirmation.getByRole("button", { name: "确认执行", exact: true }),
  ).toBeVisible();
  await expect(confirmation).toHaveAttribute("open");
  await expect(confirmation.locator(".tool-summary")).toContainText("喝水提醒");
  await expect(confirmation.locator(".tool-summary")).toContainText(
    "Asia/Shanghai",
  );
  await noHorizontalOverflow(page);
  await page.screenshot({
    path: "artifacts/agent-ui/tool-confirmation-mobile.png",
    fullPage: true,
  });
  await confirmation.getByRole("button", { name: "拒绝", exact: true }).click();
  await expect(
    page.locator(".message-assistant .message-content").last(),
  ).toContainText("这次不创建提醒");
  expect(modelRequests).toHaveLength(4);
  await expect(
    confirmation.getByRole("button", { name: "确认执行", exact: true }),
  ).toHaveCount(0);
  await expect(confirmation).toContainText("已拒绝");
  expect(
    await page.evaluate(async () => {
      const databasePath = "/src/data/db/index.ts";
      const { db } = await import(/* @vite-ignore */ databasePath);
      return db.schedules.count();
    }),
  ).toBe(0);
});
