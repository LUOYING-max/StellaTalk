import { test, expect, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

const baseUrl = "https://api.moonshot.cn/v1";
const currentModel = "kimi-k2.6";
const fakeKey = "sk-e2e-fake-kimi-key-not-a-real-credential";

test.setTimeout(90000);
test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
});

async function openKimi(page: Page) {
  await page.goto("/settings/connections", { waitUntil: "domcontentloaded" });
  await page.locator(".provider-preset").filter({ hasText: "Kimi" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("#connection-url")).toHaveValue(baseUrl);
  await expect(dialog.locator("#connection-url")).toBeHidden();
  await expect(dialog.locator("#connection-model")).toHaveValue(currentModel);
  return dialog;
}

async function mockKimi(page: Page) {
  const models: string[] = [];
  await page.route(`${baseUrl}/chat/completions`, async (route) => {
    expect(route.request().headers().authorization).toBe(`Bearer ${fakeKey}`);
    const body = route.request().postDataJSON() as { model: string };
    models.push(body.model);
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      headers: { "access-control-allow-origin": "*" },
      body: 'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    });
  });
  return models;
}

test("Kimi快捷配置可测试真实正文，编辑模型后清除旧成功结果", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const models = await mockKimi(page);
  const dialog = await openKimi(page);
  await dialog.locator("#connection-key").fill(fakeKey);
  await dialog.getByRole("button", { name: "保存连接", exact: true }).click();
  await page
    .getByRole("button", { name: "同意保存并同步", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  const card = page.locator(".connection-card").filter({ hasText: "Kimi" });
  await card.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(card.getByRole("status")).toContainText("连接成功");
  await card.getByRole("button", { name: "编辑连接", exact: true }).click();
  await dialog.locator("#connection-model").fill("kimi-custom-account-model");
  await expect(card.getByRole("status")).toHaveCount(0);
  await dialog.getByRole("button", { name: "保存连接", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card.getByRole("status")).toHaveCount(0);
  await card.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(card.getByRole("status")).toContainText("连接成功");
  expect(models).toEqual([currentModel, "kimi-custom-account-model"]);
});

test("已存Kimi K2.5显示退役提示，明确选择当前默认模型后才更新", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const models = await mockKimi(page);
  const dialog = await openKimi(page);
  await dialog.locator(".connection-options > summary").click();
  await dialog.locator("#connection-name").fill("我的旧Kimi");
  await dialog.locator(".connection-options > summary").click();
  await dialog.locator("#connection-model").fill("kimi-k2.5");
  await dialog.locator("#connection-key").fill(fakeKey);
  await expect(dialog.getByRole("note")).toContainText(
    "2026 年 8 月 31 日退役",
  );
  await dialog.getByRole("button", { name: "保存连接", exact: true }).click();
  await page
    .getByRole("button", { name: "同意保存并同步", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  const card = page
    .locator(".connection-card")
    .filter({ hasText: "我的旧Kimi" });
  await expect(card.getByRole("note")).toContainText("已保存配置不会自动修改");
  await expect(card).toContainText("kimi-k2.5");
  await page.reload();
  await card.getByRole("button", { name: "编辑连接", exact: true }).click();
  await expect(dialog.locator("#connection-model")).toHaveValue("kimi-k2.5");
  await expect(dialog.getByRole("note")).toContainText("退役");
  await dialog
    .getByRole("button", { name: "使用默认模型", exact: true })
    .click();
  await expect(dialog.locator("#connection-model")).toHaveValue(currentModel);
  await expect(dialog.getByRole("note")).toHaveCount(0);
  await expect(card).toContainText("kimi-k2.5");
  await dialog.getByRole("button", { name: "保存连接", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card.getByRole("note")).toHaveCount(0);
  await card.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(card.getByRole("status")).toContainText("连接成功");
  expect(models).toEqual([currentModel]);
});
