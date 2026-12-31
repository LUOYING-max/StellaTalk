import { test, expect, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test.beforeEach(async ({ page }) => {
  test.setTimeout(120_000);
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/personas", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("button", { name: "创建伙伴", exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts";
    const storePath = "/src/stores/workspace.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    const now = Date.now();
    const services = [
      {
        id: "picker-alpha",
        displayName: "星河服务",
        defaultModel: "alpha-model",
      },
      {
        id: "picker-beta",
        displayName: "云海服务",
        defaultModel: "beta-model",
      },
      ...Array.from({ length: 22 }, (_, index) => ({
        id: `picker-extra-${index + 1}`,
        displayName: `备用服务 ${String(index + 1).padStart(2, "0")} · 手机菜单滚动验收`,
        defaultModel: `extra-model-${index + 1}`,
      })),
    ];
    await db.ai_connections.bulkPut(
      services.map((service) => ({
        ...service,
        providerType: "openai",
        baseUrl: "https://picker.example.test/v1",
        apiKeyRef: "",
        enabled: true,
        requestTimeoutMs: 10000,
        maxRetries: 0,
        createdAt: now,
        updatedAt: now,
      })),
    );
    await useWorkspaceStore().refresh();
  });
  await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
});

async function showModel(page: Page) {
  const dialog = page.getByRole("dialog");
  const details = dialog.locator("details.persona-options").filter({
    has: page.locator("summary").filter({ hasText: /^模型参数$/ }),
  });
  if (
    !(await details.evaluate((element) => (element as HTMLDetailsElement).open))
  )
    await details.locator(":scope > summary").click();
  return dialog.getByLabel("模型", { exact: true });
}

async function chooseService(page: Page, name: string) {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "AI 服务", exact: true }).click();
  await dialog.getByRole("option", { name, exact: true }).click();
  await expect(dialog.getByRole("listbox")).toHaveCount(0);
}

async function savedPersona(page: Page) {
  return page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    return (await db.personas.toArray()).find(
      (persona: { name: string }) => persona.name === "服务选择验收伙伴",
    );
  });
}

async function saveAndReopen(page: Page) {
  await page.getByRole("button", { name: "保存伙伴", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("button", { name: "编辑服务选择验收伙伴", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
}

test("手机选择AI服务自动更新模型，保存重开保留，稍后选择可清空并保存", async ({
  page,
}) => {
  const dialog = page.getByRole("dialog");
  const picker = dialog.getByRole("combobox", { name: "AI 服务", exact: true });
  await dialog
    .getByLabel("伙伴的名字", { exact: true })
    .fill("服务选择验收伙伴");
  await expect(picker).toContainText("稍后选择");
  await expect(dialog.locator("select#persona-connection")).toHaveCount(0);

  await chooseService(page, "星河服务");
  let model = await showModel(page);
  await expect(model).toHaveValue("alpha-model");
  await model.fill("alpha-custom-model");
  await page.screenshot({ path: ".cache/persona-editor-configured-390.png" });
  await dialog.locator(".agent-capabilities > summary").click();
  await dialog
    .getByRole("checkbox", { name: "启用伙伴能力", exact: true })
    .check();
  expect(await dialog.locator(".capability-option").count()).toBeGreaterThan(0);
  await model.scrollIntoViewIfNeeded();
  await expect(model).toBeInViewport();
  await expect(dialog.getByLabel("温度", { exact: true })).toBeInViewport();
  await expect(
    dialog.getByRole("button", { name: "保存伙伴", exact: true }),
  ).toBeInViewport();
  const expanded = await dialog.locator(".dialog-body").evaluate((element) => ({
    scrollTop: element.scrollTop,
    overflow: element.scrollWidth - element.clientWidth,
  }));
  expect(expanded.scrollTop).toBeGreaterThan(0);
  expect(expanded.overflow).toBeLessThanOrEqual(1);
  await page.screenshot({
    path: ".cache/persona-editor-configured-expanded-390.png",
  });
  await saveAndReopen(page);
  await expect(picker).toContainText("星河服务");
  model = await showModel(page);
  await expect(model).toHaveValue("alpha-custom-model");
  expect(await savedPersona(page)).toMatchObject({
    connectionId: "picker-alpha",
    model: "alpha-custom-model",
  });
  expect(await savedPersona(page)).not.toHaveProperty("maxOutputTokens");

  await chooseService(page, "云海服务");
  await expect(model).toHaveValue("beta-model");
  await saveAndReopen(page);
  await expect(picker).toContainText("云海服务");
  model = await showModel(page);
  await expect(model).toHaveValue("beta-model");
  expect(await savedPersona(page)).toMatchObject({
    connectionId: "picker-beta",
    model: "beta-model",
  });

  await chooseService(page, "稍后选择");
  await expect(model).toHaveValue("");
  await expect(model).toBeDisabled();
  await saveAndReopen(page);
  await expect(picker).toContainText("稍后选择");
  await expect(await showModel(page)).toHaveValue("");
  expect(await savedPersona(page)).toMatchObject({
    connectionId: "",
    model: "",
  });
});

test("手机服务菜单适配浅深色与长列表，点击外部和Esc仅关闭菜单", async ({
  page,
}) => {
  const dialog = page.getByRole("dialog");
  const picker = dialog.getByRole("combobox", { name: "AI 服务", exact: true });
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate(async (value) => {
      const storePath = "/src/stores/workspace.ts";
      const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
      await useWorkspaceStore().setSettings({ theme: value });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await picker.click();
    const menu = dialog.getByRole("listbox");
    await expect(menu).toBeVisible();
    await expect(picker).toHaveAttribute("aria-expanded", "true");
    const bounds = await menu.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const body = element.closest(".dialog-body")!.getBoundingClientRect();
      return {
        menu: {
          left: box.left,
          right: box.right,
          top: box.top,
          bottom: box.bottom,
        },
        body: {
          left: body.left,
          right: body.right,
          top: body.top,
          bottom: body.bottom,
        },
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: innerWidth,
      };
    });
    expect(bounds.menu.left).toBeGreaterThanOrEqual(bounds.body.left - 1);
    expect(bounds.menu.right).toBeLessThanOrEqual(bounds.body.right + 1);
    expect(bounds.menu.top).toBeGreaterThanOrEqual(bounds.body.top - 1);
    expect(bounds.menu.bottom).toBeLessThanOrEqual(bounds.body.bottom + 1);
    expect(bounds.scrollHeight).toBeGreaterThan(bounds.clientHeight);
    expect(bounds.documentWidth).toBeLessThanOrEqual(bounds.viewportWidth);
    await page.screenshot({
      path: `.cache/persona-service-menu-${theme}-390.png`,
      fullPage: true,
    });
    const last = menu.getByRole("option", {
      name: "备用服务 22 · 手机菜单滚动验收",
      exact: true,
    });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await last.click();
    await expect(picker).toContainText("备用服务 22");
    await expect(menu).toHaveCount(0);

    await picker.click();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(picker).toHaveAttribute("aria-expanded", "false");

    await picker.click();
    await dialog.locator(".dialog-header h2").click();
    await expect(menu).toHaveCount(0);
    await expect(dialog).toBeVisible();
  }
});
