import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { mockWorkspaceAccount } from "./workspace-account";

test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
});

const testKey = "sk-e2e-local-encrypted-only-12345";
const artifact = (name: string) => `.cache/e2e-${name}`;

async function editPersonalProfile(page: Page) {
  await expect(page).toHaveURL(/\/settings\/data$/);
  await page
    .locator(".page-swipe-current .settings-home")
    .getByRole("button", { name: "编辑个人资料", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "编辑个人资料",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function savePersonalProfile(page: Page) {
  const dialog = page.getByRole("dialog", {
    name: "编辑个人资料",
    exact: true,
  });
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog).toBeHidden();
}

async function openPersonaDocument(page: Page, kind: "性格" | "长期记忆") {
  await page.getByRole("dialog").getByRole("tab", { name: kind === "长期记忆" ? "记忆" : "性格", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: `编辑${kind}`, exact: true })
    .click();
  const editor = page.locator(".persona-document-page");
  await expect(editor).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  return editor;
}

async function completePersonaDocument(page: Page) {
  await page
    .locator(".document-heading")
    .getByRole("button", { name: "完成", exact: true })
    .click();
  await expect(page.locator(".persona-document-page")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toBeVisible();
}

interface MockRequest {
  model: string;
  messages: { role: string; content: string }[];
}

test("手机版昵称、空联系人与本地性格记忆导入迁移", async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 390, height: 844 });
  const requests: MockRequest[] = [];
  await page.route("https://api.deepseek.com/**", async (route) => {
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
    requests.push(route.request().postDataJSON() as MockRequest);
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      headers: { "access-control-allow-origin": "*" },
      body: 'data: {"choices":[{"delta":{"content":"我记得你喜欢樱花。"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    });
  });
  await visit(page, "/chats");
  await expect(page.locator(".profile-entry h1")).toHaveText("我");
  await page
    .getByRole("navigation", { name: "移动端导航" })
    .getByRole("link", { name: "联系人", exact: true })
    .click();
  await expect(page.locator(".contact-row")).toHaveCount(0);
  await visit(page, "/settings/data");
  await editPersonalProfile(page);
  await page.getByLabel("昵称", { exact: true }).fill("小樱");
  await savePersonalProfile(page);
  await page.locator(".appearance-panel > summary").click();
  await page.getByRole("radio", { name: "樱花", exact: true }).check();
  await visit(page, "/chats");
  await expect(page.locator(".profile-entry h1")).toHaveText("小樱");
  await page.screenshot({
    path: artifact("mobile-nickname-home.png"),
    fullPage: true,
  });
  await addConnection(page);
  await visit(page, "/settings/personas");
  await expect(page.locator(".persona-card")).toHaveCount(0);
  await expect(page.getByText("角色模板", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("伙伴的名字").fill("樱");
  let editor = await openPersonaDocument(page, "性格");
  await editor.getByLabel("角色提示词", { exact: true }).fill("性格：温柔简洁");
  await completePersonaDocument(page);
  editor = await openPersonaDocument(page, "长期记忆");
  await editor.getByLabel("长期记忆", { exact: true }).fill("保留的旧记忆");
  await editor.getByLabel("本地记忆文档", { exact: true }).setInputFiles({
    name: "memory.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("\uFEFF# 共同记忆\r\n用户喜欢樱花", "utf8"),
  });
  await expect(editor.getByLabel("长期记忆", { exact: true })).toHaveValue(
    "保留的旧记忆\n\n# 共同记忆\n用户喜欢樱花",
  );
  await completePersonaDocument(page);
  editor = await openPersonaDocument(page, "性格");
  await editor.getByLabel("本地记忆文档", { exact: true }).setInputFiles({
    name: "personality.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("习惯：称呼用户为小樱", "utf8"),
  });
  await completePersonaDocument(page);
  editor = await openPersonaDocument(page, "性格");
  await expect(editor.getByLabel("角色提示词", { exact: true })).toHaveValue(
    "性格：温柔简洁\n\n习惯：称呼用户为小樱",
  );
  const downloading = page.waitForEvent("download");
  await editor
    .getByRole("button", { name: "导出性格", exact: true })
    .click();
  const document = await downloading;
  expect(document.suggestedFilename()).toBe("樱-性格.md");
  const path = artifact("persona-personality.md");
  await document.saveAs(path);
  const exported = await readFile(path, "utf8");
  expect(exported).toBe("性格：温柔简洁\n\n习惯：称呼用户为小樱");
  expect(exported).not.toContain("共同记忆");
  expect(exported).not.toContain("保留的旧记忆");
  expect(exported).not.toContain(testKey);
  await page.setViewportSize({ width: 320, height: 780 });
  await editor.getByRole("button", { name: "导入性格", exact: true }).scrollIntoViewIfNeeded();
  await assertNoOverflow(page);
  expect(
    await editor.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: artifact("mobile-memory-editor.png"),
    fullPage: true,
  });
  await completePersonaDocument(page);
  await dialog.getByRole("button", { name: "保存伙伴", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "编辑樱", exact: true }).click();
  editor = await openPersonaDocument(page, "长期记忆");
  await expect(editor.getByLabel("长期记忆", { exact: true })).toHaveValue(
    /用户喜欢樱花/,
  );
  await editor.getByRole("button", { name: "取消", exact: true }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await visit(page, "/settings/connections");
  await page
    .locator(".connection-card")
    .getByRole("button", { name: "编辑连接", exact: true })
    .click();
  await page.getByRole("dialog").locator("#connection-key").fill(testKey);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "保存连接", exact: true })
    .click();
  await page
    .getByRole("button", { name: "同意保存并同步", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await visit(page, "/settings/personas");
  await page.getByRole("button", { name: "与樱聊一聊", exact: true }).click();
  await page
    .getByLabel("聊天消息", { exact: true })
    .fill("你还记得我喜欢什么吗？");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message-assistant.message-sent")).toContainText(
    "我记得你喜欢樱花",
  );
  await expect(page.locator(".message-user .message-meta strong")).toHaveText(
    "小樱",
  );
  expect(
    requests.at(-1)?.messages.find((message) => message.role === "system")
      ?.content,
  ).toContain("用户喜欢樱花");
  expect(
    requests.at(-1)?.messages.find((message) => message.role === "system")
      ?.content,
  ).toContain("习惯：称呼用户为小樱");
  await assertNoOverflow(page);
  await page.screenshot({
    path: artifact("mobile-memory-chat.png"),
    fullPage: true,
  });
  await visit(page, "/settings/personas");
  await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
  await dialog.getByLabel("伙伴的名字").fill("樱的迁移副本");
  editor = await openPersonaDocument(page, "性格");
  await editor.getByLabel("本地记忆文档", { exact: true }).setInputFiles({
    name: "persona-personality.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(exported, "utf8"),
  });
  await expect(editor.getByLabel("角色提示词", { exact: true })).toHaveValue(
    exported,
  );
  await completePersonaDocument(page);
  await expect(dialog.getByLabel("伙伴的名字")).toHaveValue("樱的迁移副本");
  await expect(dialog.getByLabel("模型", { exact: true })).toHaveValue(
    "deepseek-chat",
  );
  await dialog.getByRole("button", { name: "保存伙伴", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const stored = await readDatabase(page);
  const personas = stored.personas as {
    name: string;
    memory: string;
    systemPrompt: string;
  }[];
  const imported = personas.find((persona) => persona.name === "樱的迁移副本");
  expect(imported?.systemPrompt).toBe(exported);
  expect(imported?.memory).toBe("");
  expect(personas.find((persona) => persona.name === "樱")?.memory).toContain(
    "用户喜欢樱花",
  );
});

async function readDatabase(page: Page) {
  return page.evaluate(async () => {
    const path = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ path);
    const result: Record<string, unknown[]> = {};
    await Promise.all(
      [
        "ai_connections",
        "credentials",
        "personas",
        "conversations",
        "spaces",
        "space_members",
        "messages",
        "schedules",
        "schedule_runs",
        "settings",
      ].map(async (name) => {
        result[name] = await db[name].toArray();
      }),
    );
    return result;
  });
}

async function visit(page: Page, path: string) {
  if (page.url().startsWith(test.info().project.use.baseURL!)) {
    await page.evaluate((target) => {
      history.pushState({}, "", target);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, path);
  } else
    await page.goto(path, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await expect(page.locator("#main-content > *").first()).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.locator(".loading-state")).toHaveCount(0, {
    timeout: 60_000,
  });
}
async function addConnection(page: Page, name = "验收 DeepSeek") {
  await visit(page, "/settings/connections");
  await page.getByRole("button", { name: "添加连接", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("summary").filter({ hasText: "更多设置" }).click();
  await dialog.getByLabel("连接名称").fill(name);
  await dialog.locator("#connection-url").fill("https://api.deepseek.com/v1");
  await dialog.locator("#connection-model").fill("deepseek-chat");
  await expect(dialog.locator("#connection-model")).toHaveValue(
    "deepseek-chat",
  );
  await dialog.locator("#connection-key").fill(testKey);
  await dialog.getByRole("button", { name: "保存连接", exact: true }).click();
  await page
    .getByRole("button", { name: "同意保存并同步", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.locator(".connection-card").filter({ hasText: name }),
  ).toBeVisible();
}
async function configurePersonas(page: Page) {
  await visit(page, "/settings/personas");
  for (const name of ["Stella", "知更", "灵感"]) {
    const edit = page.getByRole("button", { name: `编辑${name}`, exact: true });
    if (await edit.count()) await edit.click();
    else {
      await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
      await page.getByLabel("伙伴的名字", { exact: true }).fill(name);
      const editor = await openPersonaDocument(page, "性格");
      await editor
        .getByLabel("角色提示词", { exact: true })
        .fill(`你是 ${name}，请用清晰友好的中文回应。`);
      await completePersonaDocument(page);
    }
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("combobox", { name: "AI 服务", exact: true })
      .click();
    await dialog
      .getByRole("option", { name: "验收 DeepSeek", exact: true })
      .click();
    await expect(dialog.getByLabel("模型", { exact: true })).toHaveValue(
      "deepseek-chat",
    );
    await dialog.getByRole("button", { name: "保存伙伴", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
}
async function assertNoOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({
    width: innerWidth,
    scroll: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect(dimensions.scroll, JSON.stringify(dimensions)).toBeLessThanOrEqual(
    dimensions.width + 1,
  );
  expect(dimensions.body, JSON.stringify(dimensions)).toBeLessThanOrEqual(
    dimensions.width + 1,
  );
}

test("桌面完整链路：连接、角色、SSE 私聊、取消重试、三人群聊、任务和脱敏数据", async ({
  page,
}) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
  await page.setViewportSize({ width: 1440, height: 1080 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const requests: MockRequest[] = [];
  let waitingForStop: (() => void) | undefined;
  let stopRequestStarted: (() => void) | undefined;
  const delayedStarted = new Promise<void>((resolve) => {
    stopRequestStarted = resolve;
  });
  let attempt = 0;
  await page.route("https://api.deepseek.com/**", async (route) => {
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
    const body = route.request().postDataJSON() as MockRequest;
    requests.push(body);
    const prompt =
      [...body.messages].reverse().find((message) => message.role === "user")
        ?.content || "";
    if (prompt === "请演示停止生成" && attempt++ === 0) {
      stopRequestStarted?.();
      await new Promise<void>((resolve) => {
        waitingForStop = resolve;
      });
    }
    const text =
      prompt === "Reply with OK."
        ? "OK"
        : prompt.includes("三位伙伴")
          ? "这是本轮角色的独立观点：先明确目标，再验证行动。"
          : prompt.includes("验收晨间任务")
            ? "晨间任务已完成：今天先做好最重要的一件事。"
            : prompt === "请演示停止生成"
              ? "重试完成，旧的取消记录已保留。"
              : "你好，这是通过 fetch 与 SSE 协议返回的验收回复。\n\n**计划**：先明确目标，再迈出第一步。";
    const events =
      [
        {
          choices: [
            { delta: { content: text.slice(0, 8) }, finish_reason: null },
          ],
        },
        {
          choices: [{ delta: { content: text.slice(8) }, finish_reason: null }],
        },
        {
          choices: [{ delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 28, completion_tokens: 39 },
        },
      ]
        .map((value) => `data: ${JSON.stringify(value)}\r\n\r\n`)
        .join("") + "data: [DONE]\r\n\r\n";
    await route
      .fulfill({
        status: 200,
        contentType: "text/event-stream; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body: events,
      })
      .catch(() => {});
  });

  await visit(page, "/chats");
  await expect(page.getByText("正在打开你的空间…")).toHaveCount(0);
  await page.screenshot({ path: artifact("desktop-home.png"), fullPage: true });
  await addConnection(page);
  await page
    .locator(".connection-card")
    .filter({ hasText: "验收 DeepSeek" })
    .getByRole("button", { name: "测试连接", exact: true })
    .click();
  await expect(page.getByText("连接成功，模型已返回响应。")).toBeVisible();
  await addConnection(page, "验收备用连接");
  await configurePersonas(page);
  await page
    .getByRole("button", { name: "与Stella聊一聊", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Stella", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "聊天消息" })
    .fill("你好，请帮助我制定计划");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message-assistant.message-sent")).toHaveCount(1);
  await expect(
    page.locator(".message-assistant .message-bubbles"),
  ).toContainText("SSE 协议");
  expect(
    requests
      .at(-1)
      ?.messages.some(
        (message) =>
          message.role === "system" && message.content.includes("Stella"),
      ),
  ).toBe(true);

  // 表情应插入当前光标位置，随后继续原有发送流程。
  const composer = page.getByRole("textbox", { name: "聊天消息" });
  await composer.fill("你好");
  await composer.evaluate((element) => {
    const textarea = element as HTMLTextAreaElement;
    textarea.focus();
    textarea.setSelectionRange(1, 1);
  });
  const emojiMenu = page.getByRole("region", { name: "表情面板", exact: true });
  const emojiTrigger = page.getByRole("button", {
    name: "打开表情包",
    exact: true,
  });
  await emojiTrigger.click();
  await page.getByRole("button", { name: "插入 😊", exact: true }).click();
  await expect(composer).toHaveValue("你😊好");
  await expect(emojiMenu).toBeVisible();
  await page.getByRole("button", { name: "收起表情面板", exact: true }).click();
  await expect(emojiMenu).toHaveCount(0);
  await emojiTrigger.click();
  await expect(emojiMenu).toBeVisible();
  await composer.click();
  await expect(emojiMenu).toHaveCount(0);
  await expect(composer).toHaveValue("你😊好");
  await emojiTrigger.click();
  await page.getByRole("button", { name: "插入 😊", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(emojiMenu).toHaveCount(0);
  await expect(emojiTrigger).toHaveAttribute("aria-expanded", "false");

  await page.getByRole("textbox", { name: "聊天消息" }).fill("请演示停止生成");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await delayedStarted;
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  await expect(
    page.locator(".message-assistant.message-cancelled"),
  ).toHaveCount(1);
  waitingForStop?.();
  await page
    .locator(".message-cancelled")
    .locator(".message-body")
    .first()
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "重新生成", exact: true }).click();
  await expect(page.locator(".message-assistant.message-sent")).toHaveCount(2);
  await expect(
    page.locator(".message-assistant.message-sent").last(),
  ).toContainText("重试完成");
  await expect(page.locator(".message-user")).toHaveCount(2);
  const privateUrl = page.url();
  await page.reload();
  await expect(page.locator(".message-assistant.message-sent")).toHaveCount(2);
  await expect(page.locator(".message-cancelled")).toHaveCount(1);
  await visit(page, "/settings/connections");
  const activeConnection = page
    .locator(".connection-card")
    .filter({ hasText: "验收 DeepSeek" });
  await expect(activeConnection).toContainText("凭据就绪");
  await expect(activeConnection).toContainText("重开自动恢复");

  await page
    .getByRole("navigation", { name: "主导航", exact: true })
    .getByRole("link", { name: "联系人", exact: true })
    .click();
  const contacts = page.getByLabel("AI 联系人", { exact: true });
  await expect(
    contacts.getByRole("region", { name: "AI 伙伴", exact: true }),
  ).toBeVisible();
  await expect(
    contacts.getByRole("region", { name: "群聊", exact: true }),
  ).toBeVisible();
  await contacts.getByRole("link", { name: "创建群聊", exact: true }).click();
  await expect(page).toHaveURL(/\/spaces\/new\/edit\?from=contacts$/);
  await expect(page.locator(".page-swipe-current > .topbar")).toHaveCount(0);
  await page.getByLabel("群聊名称").fill("三视角验收室");
  await page
    .getByLabel("群聊简介")
    .fill("让三个真实配置的角色依次讨论同一个问题。");
  for (const name of ["Stella", "知更", "灵感"])
    await page.locator(".persona-choice").filter({ hasText: name }).click();
  await page.getByLabel("总调用上限").fill("3");
  await page.getByRole("button", { name: "保存群聊", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\?panel=contacts$/);
  await contacts.getByLabel("搜索联系人", { exact: true }).fill("三视角");
  await expect(
    contacts.getByRole("button", { name: "进入三视角验收室", exact: true }),
  ).toBeVisible();
  await expect(
    contacts.getByRole("button", { name: "与Stella聊天", exact: true }),
  ).toHaveCount(0);
  await contacts
    .getByRole("link", { name: "编辑三视角验收室", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "返回联系人", exact: true }),
  ).toBeVisible();
  await page.getByLabel("群聊简介").fill("在联系人页创建，并可在这里编辑。");
  await page.getByRole("button", { name: "保存群聊", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\?panel=contacts$/);
  await contacts
    .getByRole("button", { name: "进入三视角验收室", exact: true })
    .click();
  const requestsBeforeGroup = requests.length;
  await page
    .getByRole("textbox", { name: "聊天消息" })
    .fill("请三位伙伴分别谈谈如何规划一个学习项目");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message-assistant.message-sent")).toHaveCount(3);
  await expect(
    page.getByRole("button", { name: "停止生成", exact: true }),
  ).toHaveCount(0);
  expect(requests.length - requestsBeforeGroup).toBe(3);
  const speakers = await page
    .locator(".message-assistant .message-meta strong")
    .allTextContents();
  expect(speakers).toEqual(["Stella", "知更", "灵感"]);
  await assertNoOverflow(page);
  await page.screenshot({
    path: artifact("desktop-group.png"),
    fullPage: true,
  });

  await page.context().grantPermissions(["notifications"]);
  await visit(page, "/tasks/new/edit");
  await page.getByLabel("任务名称").fill("验收晨间任务");
  await page.getByLabel("执行角色").selectOption({ label: "Stella" });
  await page
    .getByLabel("任务提示词")
    .fill("验收晨间任务：请给我一条简短的行动建议。");
  await page
    .locator(".toggle-row")
    .filter({ hasText: "启用任务" })
    .locator("input[type=checkbox]")
    .uncheck();
  await page.getByRole("button", { name: "保存任务", exact: true }).click();
  await expect(page).toHaveURL(/\/tasks$/);
  await page
    .getByRole("button", { name: "立即运行验收晨间任务", exact: true })
    .click();
  await expect(page.locator(".run-row")).toContainText("已完成");
  await page
    .locator(".run-row")
    .getByRole("link", { name: "查看结果" })
    .click();
  await expect(
    page.locator(".message-assistant.message-sent").last(),
  ).toContainText("晨间任务已完成");
  expect(page.url()).toBe(privateUrl);
  await visit(page, "/tasks");
  await page
    .getByRole("button", { name: "立即运行验收晨间任务", exact: true })
    .click();
  await expect(page.locator(".run-row")).toHaveCount(2);
  await expect(page.locator(".run-row").first()).toContainText("已完成");
  await page
    .locator(".run-row")
    .first()
    .getByRole("link", { name: "查看结果" })
    .click();
  expect(page.url()).toBe(privateUrl);

  const database = await readDatabase(page);
  expect(JSON.stringify(database)).not.toContain(testKey);
  expect(database.ai_connections).toHaveLength(2);
  expect(database.personas).toHaveLength(3);
  expect(database.messages?.length).toBeGreaterThanOrEqual(10);
  expect(database.schedule_runs).toHaveLength(2);
  expect(database.conversations).toHaveLength(2);
  expect(database.credentials).toHaveLength(2);

  await visit(page, "/settings/data");
  await page.locator(".data-disclosure > summary").click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出脱敏备份", exact: true }).click();
  const download = await downloadPromise;
  const backupPath = artifact("backup.json");
  await download.saveAs(backupPath);
  const backupText = await readFile(backupPath, "utf8");
  const backup = JSON.parse(backupText);
  expect(backup.version).toBe(3);
  expect(backup.data.messages.length).toBeGreaterThanOrEqual(10);
  expect(backupText).not.toContain(testKey);
  expect(backupText).not.toMatch(/ciphertext|kdfParams|security:device-key/);
  await visit(page, "/settings/data");
  await page.locator(".privacy-disclosure > summary").click();
  await page
    .getByRole("button", { name: "删除当前账号数据", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "删除全部数据", exact: true })
    .click();
  await expect(page).toHaveURL(/\/chats$/);
  await page.reload();
  await page
    .getByRole("navigation", { name: "主导航" })
    .getByRole("link", { name: "联系人", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "添加 AI", exact: true }),
  ).toBeVisible();
  const cleared = await readDatabase(page);
  for (const name of [
    "ai_connections",
    "credentials",
    "personas",
    "conversations",
    "spaces",
    "space_members",
    "messages",
    "schedules",
    "schedule_runs",
  ])
    expect(cleared[name], name).toHaveLength(0);
  expect(privateUrl).toContain("/chats/");
  expect(errors).toEqual([]);
});

test("390px 移动端四个导航链接与个人抽屉入口均可用", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await visit(page, "/chats");
  const navigation = page.getByRole("navigation", { name: "移动端导航" });
  await expect(navigation).toBeVisible();
  await expect(navigation.getByRole("link")).toHaveCount(4);
  await expect(navigation.getByRole("button")).toHaveCount(0);
  await page.getByLabel("搜索对话", { exact: true }).focus();
  await expect(navigation).toBeVisible();
  await page.evaluate(() => {
    document
      .querySelector<HTMLInputElement>('[aria-label="搜索对话"]')!
      .focus();
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", {
      configurable: true,
      value: window.innerHeight - 320,
    });
    viewport.dispatchEvent(new Event("resize"));
  });
  await expect(page.locator("html")).toHaveAttribute("data-keyboard", "open");
  await expect(navigation).toBeHidden();
  await expect(page.locator(".main-area")).toHaveCSS("padding-bottom", "0px");
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", {
      configurable: true,
      value: window.innerHeight,
    });
    viewport.dispatchEvent(new Event("resize"));
  });
  await expect(page.locator("html")).toHaveAttribute("data-keyboard", "closed");
  await expect(navigation).toBeVisible();
  for (const [label, path] of [
    ["消息", "/chats"],
    ["联系人", "/chats?panel=contacts"],
    ["主机", "/settings/computer"],
    ["动态", "/moments"],
  ]) {
    const entry = navigation.getByRole("link", { name: label, exact: true });
    await entry.click();
    await expect
      .poll(() => {
        const url = new URL(page.url());
        return url.pathname + url.search;
      })
      .toBe(path);
    await expect(entry).toHaveAttribute("aria-current", "page");
    await expect(entry).toHaveClass(/active/);
    await expect(navigation.locator('[aria-current="page"]')).toHaveCount(1);
    if (["主机", "动态"].includes(label!)) {
      await expect(page.locator(".page-swipe-current > .topbar")).toHaveCount(
        0,
      );
    }
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await assertNoOverflow(page);
    await page.screenshot({
      path: artifact(`mobile-${label}.png`),
      fullPage: true,
    });
  }
  await navigation.getByRole("link", { name: "消息", exact: true }).click();
  await page.getByRole("button", { name: "我的资料", exact: true }).click();
  await expect(page.locator(".profile-drawer")).toBeVisible();
  await page
    .locator(".profile-footer")
    .getByRole("link", { name: "设置", exact: true })
    .click();
  await page
    .getByRole("navigation", { name: "设置分类", exact: true })
    .getByRole("link", { name: /^AI 连接/ })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings\/connections$/);
  await expect(navigation.locator('[aria-current="page"]')).toHaveCount(0);
  await page.getByRole("button", { name: "添加连接", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await assertNoOverflow(page);
  await page.screenshot({
    path: artifact("mobile-connection-dialog.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "关闭弹窗", exact: true }).click();
  await visit(page, "/settings/data");
  await page.locator(".appearance-panel > summary").click();
  await page.getByRole("radio", { name: "深色", exact: true }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await navigation.getByRole("link", { name: "联系人", exact: true }).click();
  await assertNoOverflow(page);
  await page.screenshot({
    path: artifact("mobile-dark-spaces.png"),
    fullPage: true,
  });
  await visit(page, "/spaces/new/edit");
  await assertNoOverflow(page);
  await visit(page, "/tasks/new/edit");
  await assertNoOverflow(page);
  expect(errors).toEqual([]);
});

test("桌面樱绊标识实际加载，左下头像及顶栏昵称签名保持正确布局", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await visit(page, "/settings/data");
  await editPersonalProfile(page);
  await page.getByLabel("昵称", { exact: true }).fill("流星");
  await page
    .getByLabel("个性签名", { exact: true })
    .fill("把今天的小事，慢慢说给你听。");
  const avatar = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#b7758c";
    context.fillRect(0, 0, 64, 64);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  await page.getByLabel("我的头像文件", { exact: true }).setInputFiles({
    name: "desktop-profile.png",
    mimeType: "image/png",
    buffer: Buffer.from(avatar, "base64"),
  });
  await page.getByRole("button", { name: "使用此头像", exact: true }).click();
  await expect(
    page
      .getByRole("button", { name: "上传我的头像", exact: true })
      .locator("img"),
  ).toBeVisible();
  await savePersonalProfile(page);
  await visit(page, "/chats");
  const titlebar = page.locator(".desktop-titlebar");
  const brand = titlebar.getByRole("link", {
    name: "樱绊 聊天",
    exact: true,
  });
  await expect(brand).toBeVisible();
  await expect(brand).toHaveText("樱绊");
  await expect
    .poll(() =>
      brand
        .locator("img")
        .evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  const account = titlebar.getByRole("button", {
    name: "个人资料",
    exact: true,
  });
  const avatarEntry = page
    .locator(".sidebar")
    .getByRole("button", { name: "个人主页", exact: true });
  await expect(avatarEntry).toBeVisible();
  await expect(account).toContainText("流星");
  await expect(account).toContainText("把今天的小事，慢慢说给你听。");
  await expect(account.locator("img")).toHaveCount(0);
  await expect
    .poll(() =>
      avatarEntry
        .locator("img")
        .evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  const avatarBox = await avatarEntry.boundingBox();
  const themeBox = await page
    .locator(".sidebar")
    .getByRole("button", { name: "切换主题", exact: true })
    .boundingBox();
  expect(avatarBox).not.toBeNull();
  expect(themeBox).not.toBeNull();
  expect(avatarBox!.y + avatarBox!.height).toBeLessThanOrEqual(themeBox!.y);
  expect(themeBox!.y - avatarBox!.y - avatarBox!.height).toBeLessThan(32);
  expect(900 - avatarBox!.y - avatarBox!.height).toBeLessThan(220);
  // 个人资料来自本地偏好，刷新后仍应出现在桌面公共顶栏。
  await page.reload();
  await expect(account).toContainText("流星");
  await expect(account).toContainText("把今天的小事，慢慢说给你听。");
  await expect
    .poll(() =>
      avatarEntry
        .locator("img")
        .evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  await expect
    .poll(() =>
      brand
        .locator("img")
        .evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  await assertNoOverflow(page);
  await page.screenshot({
    path: artifact("desktop-qq-profile.png"),
    fullPage: true,
  });
  await account.click();
  await expect(page).toHaveURL(/\/chats$/);
  await expect(page.locator(".profile-drawer")).toBeVisible();
  await page
    .locator(".profile-footer")
    .getByRole("link", { name: "设置", exact: true })
    .click();
  await editPersonalProfile(page);
  await expect(page.getByLabel("个性签名", { exact: true })).toHaveValue(
    "把今天的小事，慢慢说给你听。",
  );
});

test("桌面四主题切换、刷新和路由往返后侧栏搜索保持紧凑", async ({ page }) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await addConnection(page);
  await configurePersonas(page);
  await page
    .getByRole("button", { name: "与Stella聊一聊", exact: true })
    .click();
  await expect(page).toHaveURL(/\/chats\/[^/]+$/);
  const conversationPath =
    new URL(page.url()).pathname + new URL(page.url()).search;
  async function expectCompactList() {
    const list = page.getByLabel("会话列表", { exact: true });
    const toolbar = list.locator(".list-toolbar");
    const search = list.getByRole("searchbox", {
      name: "搜索对话",
      exact: true,
    });
    const row = list.locator(".recent-main");
    await expect(toolbar).toBeVisible();
    await expect(row).toHaveCount(1);
    await expect(row).toBeVisible();
    const toolbarBox = await toolbar.boundingBox();
    const searchBox = await search.boundingBox();
    const rowBox = await row.boundingBox();
    const listBox = await list.boundingBox();
    expect(toolbarBox).not.toBeNull();
    expect(searchBox).not.toBeNull();
    expect(rowBox).not.toBeNull();
    expect(listBox).not.toBeNull();
    expect(toolbarBox!.height).toBeLessThanOrEqual(100);
    expect(searchBox!.height).toBeLessThanOrEqual(45);
    expect(rowBox!.y).toBeGreaterThanOrEqual(
      toolbarBox!.y + toolbarBox!.height,
    );
    expect(rowBox!.y + rowBox!.height).toBeLessThanOrEqual(
      listBox!.y + listBox!.height,
    );
    await expect
      .poll(() =>
        page
          .locator(".desktop-titlebar .brand img")
          .evaluate((image) => (image as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
    await assertNoOverflow(page);
  }
  for (const [label, theme] of [
    ["星空", "starry"],
    ["深色", "dark"],
    ["樱花", "sakura"],
    ["浅色", "light"],
  ]) {
    await page
      .locator(".sidebar")
      .getByRole("button", { name: "切换主题", exact: true })
      .click();
    await page
      .getByRole("group", { name: "主题", exact: true })
      .getByRole("button", { name: label, exact: true })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expectCompactList();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expectCompactList();
    await visit(page, "/chats");
    await expectCompactList();
    await page.locator(".recent-main").click();
    await expect
      .poll(() => {
        const url = new URL(page.url());
        return url.pathname + url.search;
      })
      .toBe(conversationPath);
    await expectCompactList();
    await page.screenshot({
      path: artifact(`desktop-${theme}-compact-list.png`),
      fullPage: true,
    });
  }
});

test("320px 与 390px QQ式个人面板、签名及四主题切换无横向溢出", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await visit(page, "/settings/data");
  const nickname = "流星与花一起等候夜晚";
  const signature =
    "把今天的小事，慢慢说给你听。星光与樱花都可以成为一段新的记忆。";
  await editPersonalProfile(page);
  await page.getByLabel("昵称", { exact: true }).fill(nickname);
  await page.getByLabel("个性签名", { exact: true }).fill(signature);
  await savePersonalProfile(page);
  await visit(page, "/chats");
  const navigation = page.getByRole("navigation", { name: "移动端导航" });
  const profileTrigger = page.locator(".mobile-chat-header .profile-entry");
  await expect(page.locator(".profile-entry h1")).toHaveText(nickname);
  await expect(page.locator(".mobile-profile-subtitle")).toHaveText(signature);
  await expect(page.locator(".mobile-segments")).toHaveCount(0);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await assertNoOverflow(page);
    await navigation.getByRole("link", { name: "联系人", exact: true }).click();
    await expect(page.getByLabel("AI 联系人", { exact: true })).toBeVisible();
    await expect(page.getByLabel("会话列表", { exact: true })).toHaveCount(0);
    await navigation.getByRole("link", { name: "消息", exact: true }).click();
    await expect(page.getByLabel("会话列表", { exact: true })).toBeVisible();
    // 顶部头像在当前消息页唤起 QQ 式个人抽屉，不应跳转到设置页。
    await page
      .locator(".mobile-chat-header")
      .getByRole("button", { name: "我的资料", exact: true })
      .click();
    await expect(page).toHaveURL(/\/chats$/);
    const profile = page.getByRole("dialog", { name: nickname, exact: true });
    await expect(profile).toBeVisible();
    await expect(profile.locator(".profile-signature")).toHaveText(signature);
    await expect(
      profile.getByRole("link", { name: "修改个人资料", exact: true }),
    ).toHaveAttribute("href", "/settings/data");
    for (const [label, theme] of [
      ["浅色", "light"],
      ["深色", "dark"],
      ["星空", "starry"],
      ["樱花", "sakura"],
    ]) {
      const choice = profile.getByRole("button", {
        name: `切换${label}主题`,
        exact: true,
      });
      await choice.click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(choice).toHaveAttribute("aria-pressed", "true");
      await assertNoOverflow(page);
      expect(
        await profile.evaluate(
          (element) => element.scrollWidth <= element.clientWidth,
        ),
      ).toBe(true);
    }
    await page.screenshot({
      path: artifact(`mobile-profile-${width}.png`),
      fullPage: true,
    });
    await expect(profile.locator(".profile-close")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(profile).toHaveCount(0);
    await profileTrigger.click();
    await expect(profile).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(profile).toHaveCount(0);
    await expect(profileTrigger).toBeFocused();
  }
  await page.reload();
  await expect(page.locator(".mobile-profile-subtitle")).toHaveText(signature);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "sakura");
  await profileTrigger.click();
  await page
    .getByRole("dialog")
    .getByRole("link", { name: "AI 伙伴", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings\/personas$/);
  expect(errors).toEqual([]);
});

test("手机个人封面上传、主题优先、非法文件保护及刷新持久化", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await visit(page, "/chats");
  const openProfile = async () => {
    await page.locator(".mobile-chat-header .profile-entry").click();
    await expect(page.getByRole("dialog")).toBeVisible();
  };
  await openProfile();
  const profile = page.getByRole("dialog");
  const cover = profile.locator(".profile-cover img");
  const upload = profile.getByLabel("个人封面文件", { exact: true });
  await expect(upload).toBeHidden();
  await expect(cover).toHaveCount(0);
  const picture = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 540;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#1f4051";
    context.fillRect(0, 0, 960, 540);
    context.fillStyle = "#c7d9d0";
    context.fillRect(80, 80, 800, 270);
    context.fillStyle = "#e3c3b6";
    context.fillRect(80, 370, 420, 90);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  const choosing = page.waitForEvent("filechooser");
  await profile
    .getByRole("button", { name: "更换个人封面", exact: true })
    .click();
  const chooser = await choosing;
  await chooser.setFiles({
    name: "personal-cover.png",
    mimeType: "image/png",
    buffer: Buffer.from(picture, "base64"),
  });
  await expect(cover).toBeVisible();
  await expect
    .poll(() =>
      cover.evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  const source = await cover.getAttribute("src");
  expect(source).toMatch(/^data:image\/(webp|png);base64,/);
  const dimensions = await cover.evaluate((image) => ({
    width: (image as HTMLImageElement).naturalWidth,
    height: (image as HTMLImageElement).naturalHeight,
  }));
  expect(dimensions.width / dimensions.height).toBeCloseTo(16 / 9, 2);
  await profile.locator(".profile-themes > summary").click();
  for (const [label, theme] of [
    ["星空", "starry"],
    ["樱花", "sakura"],
  ]) {
    await profile
      .getByRole("button", { name: `切换${label}主题`, exact: true })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(cover).toHaveAttribute("src", source!);
    await expect(cover).toBeVisible();
  }
  await assertNoOverflow(page);
  await page.screenshot({
    path: artifact("mobile-custom-cover.png"),
    fullPage: true,
  });
  await page.reload();
  await openProfile();
  await expect(cover).toHaveAttribute("src", source!);
  await expect
    .poll(() =>
      cover.evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  await upload.setInputFiles({
    name: "invalid-cover.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"><rect width="960" height="540" fill="red"/></svg>',
      "utf8",
    ),
  });
  await expect(
    page.getByText("请选择 JPEG、PNG、GIF、WebP、MP4 或 WebM；其他视频请先导出为 MP4（H.264）或 WebM。", { exact: true }),
  ).toBeVisible();
  await expect(cover).toHaveAttribute("src", source!);
  const stored = await readDatabase(page);
  const preferences = (
    stored.settings as { key: string; value: { userCover?: string } }[]
  ).find((setting) => setting.key === "account:profile:workspace-ui-test");
  expect(preferences?.value.userCover).toBe(source);
  await page.reload();
  await openProfile();
  await expect(cover).toHaveAttribute("src", source!);
  await expect(
    profile.getByRole("button", { name: "恢复默认封面", exact: true }),
  ).toHaveCount(0);
  await expect(
    profile.getByRole("button", { name: "更换个人封面", exact: true }),
  ).toBeVisible();
  await page.reload();
  await openProfile();
  await expect(cover).toHaveAttribute("src", source!);
  await expect(profile.locator(".profile-cover")).toHaveAttribute(
    "data-theme",
    "sakura",
  );
  const saved = await readDatabase(page);
  const savedPreferences = (
    saved.settings as { key: string; value: { userCover?: string } }[]
  ).find((setting) => setting.key === "account:profile:workspace-ui-test");
  expect(savedPreferences?.value.userCover).toBe(source);
  await assertNoOverflow(page);
  expect(errors).toEqual([]);
});

test("历史关闭保留旧消息、临时消息不落库、501条完整导出及Markdown安全", async ({
  page,
}) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("https://api.deepseek.com/**", async (route) => {
    const request = route.request().postDataJSON() as MockRequest;
    const prompt =
      [...request.messages].reverse().find((message) => message.role === "user")
        ?.content || "";
    const content = prompt.includes("仅留内存")
      ? '临时回复仅留内存。\n\n<img src=x onerror="window.__markdownProbe=1">\n\n[危险链接](javascript:window.__markdownProbe=2)\n\n[安全链接](https://example.com/docs)'
      : "这是一条已保存到数据库的旧回复。";
    const body =
      [
        { choices: [{ delta: { content }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ]
        .map((event) => `data: ${JSON.stringify(event)}\n\n`)
        .join("") + "data: [DONE]\n\n";
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      headers: { "access-control-allow-origin": "*" },
      body,
    });
  });

  await addConnection(page);
  await configurePersonas(page);
  await page.getByRole("button", { name: "编辑Stella", exact: true }).click();
  await page
    .getByRole("dialog")
    .locator("summary")
    .filter({ hasText: "模型参数" })
    .click();
  await expect(
    page.getByRole("dialog").getByLabel("输出 Token 上限", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("dialog").locator(".persona-options input"),
  ).toHaveCount(2);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "保存伙伴", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("button", { name: "与Stella聊一聊", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "聊天消息" })
    .fill("这条旧消息需要保存");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message-assistant.message-sent")).toContainText(
    "已保存到数据库的旧回复",
  );
  const conversationPath =
    new URL(page.url()).pathname + new URL(page.url()).search;
  const beforePrivacy = await readDatabase(page);
  expect(beforePrivacy.messages).toHaveLength(2);

  await visit(page, "/settings/data");
  await page.getByRole("checkbox", { name: /保存聊天历史/ }).uncheck();
  await expect
    .poll(async () => {
      const database = await readDatabase(page);
      return (
        database.settings as {
          key: string;
          value: { historyEnabled?: boolean };
        }[]
      ).find((setting) => setting.key === "preferences")?.value.historyEnabled;
    })
    .toBe(false);
  await visit(page, conversationPath);
  await expect(page.locator(".message-user")).toContainText(
    "这条旧消息需要保存",
  );
  await expect(page.locator(".message-assistant")).toContainText(
    "已保存到数据库的旧回复",
  );
  await page.evaluate(() => {
    (
      window as unknown as Window & { __markdownProbe: number }
    ).__markdownProbe = 0;
  });
  await page
    .getByRole("textbox", { name: "聊天消息" })
    .fill("这条新消息仅留内存");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message-assistant.message-sent")).toHaveCount(2);
  await expect(page.locator(".message-assistant").first()).toContainText(
    "已保存到数据库的旧回复",
  );
  const temporaryReply = page.locator(".message-assistant").last();
  await expect(temporaryReply).toContainText(
    'img src=x onerror="window.__markdownProbe=1"',
  );
  await expect(temporaryReply.locator("img")).toHaveCount(0);
  await expect(temporaryReply.locator('a[href^="javascript:"]')).toHaveCount(0);
  const safeLink = temporaryReply.getByRole("link", {
    name: "安全链接",
    exact: true,
  });
  await expect(safeLink).toHaveAttribute("target", "_blank");
  await expect(safeLink).toHaveAttribute("rel", /noopener.*noreferrer/);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as Window & { __markdownProbe: number })
          .__markdownProbe,
    ),
  ).toBe(0);
  const afterPrivacy = await readDatabase(page);
  expect(afterPrivacy.messages).toHaveLength(2);
  expect(JSON.stringify(afterPrivacy)).not.toContain("这条新消息仅留内存");
  expect(JSON.stringify(afterPrivacy)).not.toContain("临时回复仅留内存");
  await visit(page, "/chats");
  await visit(page, conversationPath);
  await expect(page.locator(".message-assistant.message-sent")).toHaveCount(2);
  await expect(page.locator(".message-user").last()).toContainText(
    "这条新消息仅留内存",
  );

  const privacyDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "更多对话操作", exact: true }).click();
  await page.getByRole("button", { name: "导出当前消息", exact: true }).click();
  const temporaryExport = await privacyDownload;
  const temporaryExportPath = artifact("temporary-history.md");
  await temporaryExport.saveAs(temporaryExportPath);
  const temporaryExportText = await readFile(temporaryExportPath, "utf8");
  expect(temporaryExportText).toContain("这条旧消息需要保存");
  expect(temporaryExportText).toContain("这条新消息仅留内存");
  await page.reload();
  await expect(page.locator(".message-assistant.message-sent")).toHaveCount(1);
  await expect(page.locator(".message-user")).toHaveCount(1);
  await expect(page.locator(".message-user")).toContainText(
    "这条旧消息需要保存",
  );
  await expect(
    page.getByText("这条新消息仅留内存", { exact: true }),
  ).toHaveCount(0);

  const exportPersonaId = (await readDatabase(page)).personas?.find(
    (item) => (item as { name: string }).name === "Stella",
  ) as { id: string };
  await page.evaluate(async (personaId) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("stellatalk");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const timestamp = 1700000000000;
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(
          ["conversations", "messages"],
          "readwrite",
        );
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
        transaction.objectStore("conversations").put({
          id: "e2e-export-501",
          kind: "private",
          title: "501条消息完整导出验收",
          personaId,
          createdAt: timestamp,
          lastMessageAt: timestamp,
        });
        const messages = transaction.objectStore("messages");
        for (let index = 0; index < 501; index++)
          messages.put({
            id: `e2e-paged-${String(index).padStart(4, "0")}`,
            conversationId: "e2e-export-501",
            senderType: "assistant",
            senderPersonaId: personaId,
            content: `分页验收消息-${String(index).padStart(4, "0")}`,
            status: "sent",
            createdAt: timestamp,
            completedAt: timestamp + 1,
          });
      });
    } finally {
      database.close();
    }
    window.dispatchEvent(new Event("stellatalk:changed"));
  }, exportPersonaId.id);
  await expect(
    page.locator(".recent-main").filter({ hasText: "501条消息完整导出验收" }),
  ).toBeVisible();
  await visit(page, "/chats/e2e-export-501");
  await expect(page.locator(".message-assistant")).toHaveCount(50);
  await expect(
    page.getByText("分页验收消息-0000", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page
      .locator(".message-content")
      .getByText("分页验收消息-0500", { exact: true }),
  ).toBeVisible();
  const fullDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "更多对话操作", exact: true }).click();
  await page.getByRole("button", { name: "导出当前消息", exact: true }).click();
  const exported = await fullDownload;
  const exportPath = artifact("complete-501-messages.md");
  await exported.saveAs(exportPath);
  const exportedText = await readFile(exportPath, "utf8");
  const exportedMarkers = exportedText.match(/分页验收消息-\d{4}/g) || [];
  expect(exportedMarkers).toHaveLength(501);
  expect(new Set(exportedMarkers).size).toBe(501);
  expect(exportedMarkers[0]).toBe("分页验收消息-0000");
  expect(exportedMarkers.at(-1)).toBe("分页验收消息-0500");
  await expect(page.locator(".message-assistant")).toHaveCount(50);
  expect(errors).toEqual([]);
});

test("手机头像、本地持久化、单面板聊天和四主题验收", async ({ page }) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  const outgoingAvatarRequests: string[] = [];
  const workspaceOrigin = new URL(test.info().project.use.baseURL!).origin;
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      request.method() === "POST" &&
      url.origin !== workspaceOrigin &&
      url.origin !== "https://api.deepseek.com" &&
      !["/api/v1/me/activity", "/api/v1/me/moments/sync"].includes(url.pathname)
    )
      outgoingAvatarRequests.push(request.url());
  });
  await page.route("https://api.deepseek.com/**", async (route) => {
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
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      headers: { "access-control-allow-origin": "*" },
      body: 'data: {"choices":[{"delta":{"content":"头像与主题验收回复"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    });
  });

  await addConnection(page);
  await configurePersonas(page);
  await visit(page, "/settings/data");
  const images = await page.evaluate(() => {
    const picture = (fill: string, text: string) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 128;
      const context = canvas.getContext("2d")!;
      context.fillStyle = fill;
      context.fillRect(0, 0, 128, 128);
      context.fillStyle = "#ffffff";
      context.font = "bold 64px sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(text, 64, 68);
      return canvas.toDataURL("image/png").split(",")[1]!;
    };
    return { self: picture("#a55770", "我"), ai: picture("#596b9f", "S") };
  });
  await editPersonalProfile(page);
  await page.getByLabel("我的头像文件", { exact: true }).setInputFiles({
    name: "self.png",
    mimeType: "image/png",
    buffer: Buffer.from(images.self, "base64"),
  });
  await page.getByRole("button", { name: "使用此头像", exact: true }).click();
  const selfPreview = page
    .getByRole("button", { name: "上传我的头像", exact: true })
    .locator("img");
  await expect(selfPreview).toBeVisible();
  await expect
    .poll(() =>
      selfPreview.evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  const selfAvatar = await selfPreview.getAttribute("src");
  expect(selfAvatar).toMatch(/^data:image\/(webp|png);base64,/);
  await savePersonalProfile(page);

  await visit(page, "/settings/personas");
  await page.getByRole("button", { name: "编辑Stella", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "AI 服务", exact: true }).click();
  await dialog
    .getByRole("option", { name: "验收 DeepSeek", exact: true })
    .click();
  await dialog.getByLabel("AI 头像文件", { exact: true }).setInputFiles({
    name: "stella.png",
    mimeType: "image/png",
    buffer: Buffer.from(images.ai, "base64"),
  });
  await page.getByRole("button", { name: "使用此头像", exact: true }).click();
  const aiPreview = dialog.locator(".persona-identity img");
  await expect(aiPreview).toBeVisible();
  await expect
    .poll(() =>
      aiPreview.evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  const aiAvatar = await aiPreview.getAttribute("src");
  await dialog.getByRole("button", { name: "保存伙伴", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  const stella = page.getByRole("button", {
    name: "与Stella聊一聊",
    exact: true,
  });
  await expect(stella.locator("img")).toHaveAttribute("src", aiAvatar!);
  await expect
    .poll(() =>
      stella
        .locator("img")
        .evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  const persisted = await readDatabase(page);
  const settings = (
    persisted.settings as { key: string; value: { userAvatar?: string } }[]
  ).find((setting) => setting.key === "account:profile:workspace-ui-test");
  expect(settings?.value.userAvatar).toBe(selfAvatar);
  expect(
    (persisted.personas as { id: string; name: string; avatar: string }[]).find(
      (persona) => persona.name === "Stella",
    )?.avatar,
  ).toBe(aiAvatar);

  // 刷新后凭据自动恢复，仍允许手动更新连接。
  await visit(page, "/settings/connections");
  await page
    .locator(".connection-card")
    .filter({ hasText: "验收 DeepSeek" })
    .getByRole("button", { name: "编辑连接", exact: true })
    .click();
  await page.getByRole("dialog").locator("#connection-key").fill(testKey);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "保存连接", exact: true })
    .click();
  await page
    .getByRole("button", { name: "同意保存并同步", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await visit(page, "/chats");
  const navigation = page.getByRole("navigation", { name: "移动端导航" });
  await expect(navigation).toBeVisible();
  await expect(
    page.locator(
      ".chats-view > .conversation-column, .chats-view > .contacts-area",
    ),
  ).toHaveCount(1);
  await expect(page.getByLabel("会话列表", { exact: true })).toBeVisible();
  await expect(page.getByLabel("AI 联系人", { exact: true })).toHaveCount(0);
  await expect(
    page
      .locator(".mobile-chat-header")
      .getByRole("button", { name: "我的资料", exact: true })
      .locator("img"),
  ).toHaveAttribute("src", selfAvatar!);
  await navigation.getByRole("link", { name: "联系人", exact: true }).click();
  await expect(
    page.locator(
      ".chats-view > .conversation-column, .chats-view > .contacts-area",
    ),
  ).toHaveCount(1);
  await expect(page.getByLabel("会话列表", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("AI 联系人", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "与Stella聊天", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\/[^/]+$/);
  await expect(navigation).toBeHidden();
  await page
    .getByRole("textbox", { name: "聊天消息", exact: true })
    .fill("检查我的头像与 AI 头像");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message-assistant.message-sent")).toHaveCount(1);
  await expect(page.locator(".message-user .self-avatar img")).toHaveAttribute(
    "src",
    selfAvatar!,
  );
  await expect(
    page.locator(".message-assistant .message-avatar img"),
  ).toHaveAttribute("src", aiAvatar!);
  for (const avatar of [
    page.locator(".message-user .self-avatar img"),
    page.locator(".message-assistant .message-avatar img"),
  ])
    await expect
      .poll(() =>
        avatar.evaluate((image) => (image as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
  const conversationPath =
    new URL(page.url()).pathname + new URL(page.url()).search;
  await assertNoOverflow(page);
  await page.getByRole("link", { name: "返回聊天列表", exact: true }).click();
  await expect(navigation).toBeVisible();
  await expect(
    page.locator(
      ".chats-view > .conversation-column, .chats-view > .contacts-area",
    ),
  ).toHaveCount(1);

  await navigation.getByRole("link", { name: "消息", exact: true }).click();
  await expect(page.getByLabel("会话列表", { exact: true })).toBeVisible();
  await expect(page.locator(".recent-row").first()).toContainText(
    "头像与主题验收回复",
  );
  await page.screenshot({
    path: artifact("mobile-qq-message-list.png"),
    fullPage: true,
  });

  for (const [label, theme] of [
    ["浅色", "light"],
    ["深色", "dark"],
    ["星空", "starry"],
    ["樱花", "sakura"],
  ]) {
    await visit(page, "/settings/data");
    await page.locator(".appearance-panel > summary").click();
    await page.getByRole("radio", { name: label, exact: true }).check();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await assertNoOverflow(page);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(
      page.getByRole("radio", { name: label, exact: true }),
    ).toBeChecked();
    await visit(page, "/settings/data");
    await expect(
      page.locator(".settings-profile .user-avatar img"),
    ).toHaveAttribute("src", selfAvatar!);
    if (theme === "sakura") {
      const colors = await page.evaluate(() => ({
        background: getComputedStyle(document.documentElement).backgroundColor,
        scheme: getComputedStyle(document.documentElement).colorScheme,
      }));
      expect(colors.background).toBe("rgb(255, 250, 250)");
      expect(colors.scheme).toBe("light");
    }
    await visit(page, conversationPath);
    await expect(navigation).toBeHidden();
    await expect(
      page.locator(".message-user .self-avatar img"),
    ).toHaveAttribute("src", selfAvatar!);
    await expect(
      page.locator(".message-assistant .message-avatar img"),
    ).toHaveAttribute("src", aiAvatar!);
    await assertNoOverflow(page);
    if (theme === "sakura" || theme === "starry")
      await page.screenshot({
        path: artifact("mobile-" + theme + "-chat.png"),
        fullPage: true,
      });
  }
  expect(outgoingAvatarRequests).toEqual([]);
  expect(errors).toEqual([]);
});
