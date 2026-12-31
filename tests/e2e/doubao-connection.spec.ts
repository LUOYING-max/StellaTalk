import { test, expect, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

const fakeKey = "sk-e2e-fake-doubao-key-not-a-real-credential";
const defaultModel = "doubao-seed-2-1-pro-260915";
const arkBase = "https://ark.cn-beijing.volces.com/api/v3";

test.setTimeout(90000);
test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
});

async function openDoubao(page: Page) {
  await page.goto("/settings/connections", { waitUntil: "domcontentloaded" });
  await expect(
    page.locator(".provider-preset").filter({ hasText: "豆包" }),
  ).toHaveCount(1);
  await expect(page.locator(".provider-preset strong")).toHaveText([
    "豆包",
    "GLM · 智谱",
    "Kimi",
    "DeepSeek",
    "MiniMax",
    "Qwen · 通义千问",
    "OpenAI",
    "Anthropic",
    "Google Gemini",
    "Grok · xAI",
  ]);
  await page.locator(".provider-preset").filter({ hasText: "豆包" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("连接名称")).toHaveValue("豆包");
  await expect(dialog.locator("#connection-url")).toHaveValue(arkBase);
  await expect(dialog.getByLabel("连接名称")).toBeHidden();
  await expect(dialog.locator("#connection-url")).toBeHidden();
  await expect(dialog.locator("#connection-model")).toHaveValue(defaultModel);
  return dialog;
}

async function assertNoOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({
    viewport: innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect(dimensions.document, JSON.stringify(dimensions)).toBeLessThanOrEqual(
    dimensions.viewport + 1,
  );
  expect(dimensions.body, JSON.stringify(dimensions)).toBeLessThanOrEqual(
    dimensions.viewport + 1,
  );
  const dialog = page.getByRole("dialog");
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
}

test("豆包快捷入口预填手机配置、接入点保留及模型列表失败恢复", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let modelListStatus = 401;
  await page.route(`${arkBase}/**`, async (route) => {
    expect(route.request().headers().authorization).toBe(`Bearer ${fakeKey}`);
    expect(route.request().url()).toBe(`${arkBase}/models`);
    await route.fulfill({
      status: modelListStatus,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(
        modelListStatus === 200
          ? { data: [{ id: "ep-e2e-enabled-endpoint-12345678901234567890" }] }
          : {
              error: {
                code: "AuthenticationError",
                message: `Remote provider must not expose ${fakeKey}`,
              },
            },
      ),
    });
  });
  const dialog = await openDoubao(page);
  await expect(dialog.locator("#connection-url")).toHaveValue(arkBase);
  await expect(dialog.locator("#connection-model")).toHaveValue(defaultModel);
  await expect(dialog.locator(".model-help")).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "使用默认模型", exact: true }),
  ).toHaveCount(0);
  await expect(
    dialog.locator('optgroup[label="服务预设（需开通）"] option'),
  ).toHaveText(defaultModel);
  const model = dialog.locator("#connection-model");
  const picker = dialog.getByLabel("从列表选择默认模型");
  await expect(picker).toBeHidden();
  const endpoint = "ep-e2e-long-custom-endpoint-12345678901234567890";
  await model.fill(endpoint);
  await expect(picker).toBeHidden();
  await expect(picker).toHaveValue(endpoint);
  await expect(
    dialog.getByRole("button", { name: "使用默认模型", exact: true }),
  ).toBeVisible();
  await dialog.locator("#connection-key").fill(fakeKey);
  await dialog.getByRole("button", { name: "获取模型", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText("服务拒绝了凭据");
  await expect(dialog.getByRole("status")).toContainText(
    "请先在火山方舟开通模型",
  );
  await expect(dialog.getByRole("status")).not.toContainText(fakeKey);
  await expect(model).toHaveValue(endpoint);
  await expect(
    dialog.getByRole("button", { name: "使用默认模型", exact: true }),
  ).toBeVisible();
  modelListStatus = 200;
  await dialog.getByRole("button", { name: "获取模型", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText("已找到 1 个模型");
  await expect(picker).toBeVisible();
  const inputBox = await model.boundingBox();
  const pickerBox = await picker.boundingBox();
  expect(pickerBox!.y).toBeGreaterThanOrEqual(inputBox!.y + inputBox!.height);
  await expect(
    dialog.locator('optgroup[label="服务返回的模型"] option'),
  ).toHaveText("ep-e2e-enabled-endpoint-12345678901234567890");
  await expect(model).toHaveValue(endpoint);
  await expect(
    dialog.locator('optgroup[label="当前填写 / 已保存"] option'),
  ).toHaveText(endpoint);
  await dialog
    .getByRole("button", { name: "使用默认模型", exact: true })
    .click();
  await expect(model).toHaveValue(defaultModel);
  await expect(picker).toHaveValue(defaultModel);
  await assertNoOverflow(page);
  await model.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: ".cache/doubao-model-mobile-390.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 320, height: 780 });
  await assertNoOverflow(page);
  await expect(model).toHaveValue(defaultModel);
  const readable = await model.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const dialogBox = element
      .closest('[role="dialog"]')!
      .getBoundingClientRect();
    return box.left >= dialogBox.left && box.right <= dialogBox.right;
  });
  expect(readable).toBe(true);
});

test("豆包测试连接区分 401 凭据与 404 模型错误并隐藏远端正文", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let responseStatus = 401;
  const requests: { model: string; thinking?: { type: string } }[] = [];
  await page.route(`${arkBase}/**`, async (route) => {
    expect(route.request().headers().authorization).toBe(`Bearer ${fakeKey}`);
    expect(route.request().url()).toBe(`${arkBase}/chat/completions`);
    requests.push(route.request().postDataJSON());
    await route.fulfill({
      status: responseStatus,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        error: {
          code:
            responseStatus === 401
              ? "AuthenticationError"
              : "InvalidEndpointOrModel.NotFound",
          message: `Remote provider must not expose ${fakeKey}`,
        },
      }),
    });
  });
  const dialog = await openDoubao(page);
  await dialog.locator("#connection-key").fill(fakeKey);
  await dialog.getByRole("button", { name: "保存连接", exact: true }).click();
  await page
    .getByRole("button", { name: "同意保存并同步", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  const card = page.locator(".connection-card").filter({ hasText: "豆包" });
  await expect(card).toContainText(defaultModel);
  await card.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(card.getByRole("status")).toContainText(
    "服务拒绝了凭据，请检查 Key 与模型访问权限。",
  );
  await expect(card.getByRole("status")).not.toContainText(fakeKey);
  responseStatus = 404;
  await card.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(card.getByRole("status")).toContainText(
    "模型或推理接入点不存在、尚未开通或未启用，请检查完整模型 ID、接入点状态和模型开通情况。",
  );
  await expect(card.getByRole("status")).not.toContainText(fakeKey);
  expect(requests).toHaveLength(2);
  expect(requests.every((request) => request.model === defaultModel)).toBe(
    true,
  );
  expect(
    requests.every((request) => request.thinking?.type === "disabled"),
  ).toBe(true);
  await card.getByRole("button", { name: "编辑连接", exact: true }).click();
  const customEndpoint = "ep-e2e-saved-endpoint-1234567890";
  await dialog.locator("#connection-model").fill(customEndpoint);
  await dialog.getByRole("button", { name: "保存连接", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(
    page.locator(".provider-preset").filter({ hasText: "豆包" }),
  ).toHaveCount(1);
  await card.getByRole("button", { name: "编辑连接", exact: true }).click();
  await expect(dialog.getByLabel("连接名称")).toHaveValue("豆包");
  await expect(dialog.locator("#connection-url")).toHaveValue(arkBase);
  await expect(dialog.getByText("留空不修改", { exact: true })).toBeVisible();
  await expect(dialog.locator("#connection-model")).toHaveValue(customEndpoint);
  await expect(dialog.getByLabel("从列表选择默认模型")).toHaveValue(
    customEndpoint,
  );
  await expect(
    dialog.getByRole("button", { name: "使用默认模型", exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel("从列表选择默认模型")).toBeHidden();
  await assertNoOverflow(page);
});
