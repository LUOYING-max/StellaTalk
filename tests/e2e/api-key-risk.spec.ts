import { mkdir } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

const fakeKey = "sk-e2e-risk-prompt-not-a-real-credential";

async function localConnectionCount(page: Page) {
  return page.evaluate(async () => {
    const path = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ path);
    return db.ai_connections.count();
  });
}

async function assertFitsPhone(page: Page, dialog: Locator) {
  const viewport = page.viewportSize()!;
  // Element Plus animates the dialog into place; inspect its settled bounds.
  await expect
    .poll(async () => {
      const bounds = await dialog.boundingBox();
      return (
        !!bounds &&
        bounds.x >= 0 &&
        bounds.y >= 0 &&
        bounds.x + bounds.width <= viewport.width + 1 &&
        bounds.y + bounds.height <= viewport.height + 1
      );
    })
    .toBe(true);
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}

for (const width of [320, 390]) {
  test(`手机 ${width}px 新 Key 保存前提示风险，取消不上传，明确确认后保持默认同步`, async ({
    page,
  }) => {
    await mockWorkspaceAccount(page);
    const uploads: { data: { apiKey?: string; defaultModel?: string } }[] = [];
    await page.route("**/api/v1/me/vault/connection/*", async (route) => {
      if (route.request().method() === "PUT")
        uploads.push(route.request().postDataJSON());
      await route.fallback();
    });
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await page.goto("/settings/connections");
    await page.getByRole("button", { name: "添加连接", exact: true }).click();
    const editor = page.getByRole("dialog", {
      name: "添加 AI 连接",
      exact: true,
    });
    await editor.getByLabel("API Key", { exact: true }).fill(fakeKey);
    await editor.getByRole("button", { name: "保存连接", exact: true }).click();

    const warning = page.getByRole("dialog", {
      name: "API Key 安全提醒",
      exact: true,
    });
    await expect(warning).toBeVisible();
    await expect(warning).toContainText("加密");
    await expect(warning).toContainText("服务器");
    await expect(warning).toContainText("攻击");
    await expect(warning).toContainText("泄露");
    await expect(warning).toContainText("额度");
    await expect(warning).toContainText("定期");
    await expect(warning).toContainText("撤销");
    await expect(warning).toContainText(/重新生成|重新创建/);
    await expect(warning).not.toContainText(fakeKey);
    expect(uploads).toHaveLength(0);
    expect(await localConnectionCount(page)).toBe(0);
    await assertFitsPhone(page, warning);
    await mkdir("artifacts/key-risk", { recursive: true });
    await page.screenshot({ path: `artifacts/key-risk/prompt-${width}.png` });

    await warning
      .getByRole("button", { name: "返回修改", exact: true })
      .click();
    await expect(warning).toHaveCount(0);
    await expect(editor).toBeVisible();
    await expect(editor.getByLabel("API Key", { exact: true })).toHaveValue(
      fakeKey,
    );
    expect(uploads).toHaveLength(0);
    expect(await localConnectionCount(page)).toBe(0);

    await editor.getByRole("button", { name: "保存连接", exact: true }).click();
    await expect(warning).toBeVisible();
    await warning
      .getByRole("button", { name: "同意保存并同步", exact: true })
      .click();
    await expect(editor).toHaveCount(0);
    await expect(page.locator(".connection-card")).toHaveCount(1);
    expect(await localConnectionCount(page)).toBe(1);
    expect(uploads).toHaveLength(1);
    expect(uploads[0]!.data.apiKey).toBe(fakeKey);

    await page.getByRole("button", { name: "编辑连接", exact: true }).click();
    const editing = page.getByRole("dialog", {
      name: "编辑 AI 连接",
      exact: true,
    });
    await expect(editing.getByLabel("API Key", { exact: true })).toHaveValue(
      "",
    );
    await editing.locator("#connection-model").fill("edited-model");
    await editing
      .getByRole("button", { name: "保存连接", exact: true })
      .click();
    await expect(editing).toHaveCount(0);
    await expect(warning).toHaveCount(0);
    expect(uploads).toHaveLength(2);
    expect(uploads[1]!.data).toMatchObject({
      apiKey: fakeKey,
      defaultModel: "edited-model",
    });
  });
}
