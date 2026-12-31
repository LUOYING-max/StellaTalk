import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});

async function openExtensions(page: Page) {
  const capabilities = page.locator(".agent-capabilities");
  await capabilities.locator(":scope > summary").tap();
  await capabilities.locator(".mcp-options > summary").tap();
  return capabilities;
}

test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
  await page.route("**/api/v1/me/agent/mcp/servers", async (route) => {
    await route.fulfill({
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "*",
      },
      json: {
        data: [
          {
            id: "exa",
            name: "Exa 搜索",
            url: "https://mcp.exa.ai/mcp",
            enabled: true,
            hasToken: false,
          },
        ],
      },
    });
  });
  await page.goto("/settings/personas", { waitUntil: "domcontentloaded" });
});

test("手机 MCP 勾选和取消保存后跨页面返回并重载仍保留权限", async ({
  page,
}) => {
  await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("伙伴的名字", { exact: true })
    .fill("MCP 选择验收伙伴");
  await openExtensions(page);
  const exa = dialog.getByRole("checkbox", { name: /Exa 搜索/ });
  await exa.tap();
  await expect(exa).toBeChecked();
  await dialog.getByRole("button", { name: "保存伙伴", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page
    .locator(".bottom-nav")
    .getByRole("link", { name: "消息", exact: true })
    .click();
  await page.getByRole("button", { name: "我的资料", exact: true }).click();
  await page.locator('.profile-drawer a[href="/settings/personas"]').click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page
    .getByRole("button", { name: "编辑MCP 选择验收伙伴", exact: true })
    .click();
  await openExtensions(page);
  await expect(exa).toBeChecked();
  await exa.tap();
  await expect(exa).not.toBeChecked();
  await dialog.getByRole("button", { name: "保存伙伴", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page
    .locator(".bottom-nav")
    .getByRole("link", { name: "消息", exact: true })
    .click();
  await page.getByRole("button", { name: "我的资料", exact: true }).click();
  await page.locator('.profile-drawer a[href="/settings/personas"]').click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page
    .getByRole("button", { name: "编辑MCP 选择验收伙伴", exact: true })
    .click();
  await openExtensions(page);
  await expect(exa).not.toBeChecked();
});

test("手机从未保存的伙伴草稿前往 MCP 商店再返回可继续勾选，取消不提交", async ({
  page,
}) => {
  await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("伙伴的名字", { exact: true })
    .fill("尚未保存的 MCP 草稿");
  await openExtensions(page);
  await dialog.getByRole("checkbox", { name: /Exa 搜索/ }).tap();
  await dialog
    .getByRole("link", { name: "打开 MCP 商店", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "MCP 商店", exact: true }),
  ).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await page.goBack();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("伙伴的名字", { exact: true })).toHaveValue(
    "尚未保存的 MCP 草稿",
  );
  await openExtensions(page);
  await expect(
    dialog.getByRole("checkbox", { name: /Exa 搜索/ }),
  ).toBeChecked();
  expect(
    await page.evaluate(async () => {
      const dbPath = "/src/data/db/index.ts";
      const { db } = await import(/* @vite-ignore */ dbPath);
      return (await db.personas.toArray()).some(
        (persona: { name: string }) => persona.name === "尚未保存的 MCP 草稿",
      );
    }),
  ).toBe(false);
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
  await openExtensions(page);
  await expect(
    dialog.getByRole("checkbox", { name: /Exa 搜索/ }),
  ).not.toBeChecked();
});

test("已有伙伴勾选 MCP 即保存，立即关闭离页和重载不丢失，也不保存名字草稿", async ({
  page,
}) => {
  await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("伙伴的名字", { exact: true })
    .fill("MCP 自动保存伙伴");
  await dialog.getByRole("button", { name: "保存伙伴", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const edit = page.getByRole("button", {
    name: "编辑MCP 自动保存伙伴",
    exact: true,
  });
  await edit.click();
  await dialog
    .getByLabel("伙伴的名字", { exact: true })
    .fill("不应自动保存的名字");
  await openExtensions(page);
  await page.route("**/api/v1/me/vault/persona/*", async (route) => {
    if (route.request().method() === "PUT")
      await new Promise((resolve) => setTimeout(resolve, 500));
    await route.fallback();
  });
  const exa = dialog.getByRole("checkbox", { name: /Exa 搜索/ });
  await exa.tap();
  await expect(dialog.locator(".mcp-options")).toContainText(
    "正在保存 MCP 选择",
  );
  await dialog.getByRole("button", { name: "关闭弹窗", exact: true }).click();
  await page
    .locator(".bottom-nav")
    .getByRole("link", { name: "消息", exact: true })
    .click();
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const dbPath = "/src/data/db/index.ts";
        const { db } = await import(/* @vite-ignore */ dbPath);
        const persona = (await db.personas.toArray()).find(
          (entry: { name: string }) => entry.name === "MCP 自动保存伙伴",
        );
        return persona?.agent?.tools.includes("mcp:exa");
      }),
    )
    .toBe(true);
  await page.getByRole("button", { name: "我的资料", exact: true }).click();
  await page.locator('.profile-drawer a[href="/settings/personas"]').click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await edit.click();
  await expect(dialog.getByLabel("伙伴的名字", { exact: true })).toHaveValue(
    "MCP 自动保存伙伴",
  );
  await openExtensions(page);
  await expect(exa).toBeChecked();
  await exa.tap();
  await expect(dialog.locator(".mcp-options")).toContainText("MCP 选择已保存");
  await dialog.getByRole("button", { name: "关闭弹窗", exact: true }).click();
  await page
    .locator(".bottom-nav")
    .getByRole("link", { name: "消息", exact: true })
    .click();
  await page.getByRole("button", { name: "我的资料", exact: true }).click();
  await page.locator('.profile-drawer a[href="/settings/personas"]').click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await edit.click();
  await openExtensions(page);
  await expect(exa).not.toBeChecked();
});
