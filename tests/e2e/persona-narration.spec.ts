import { mkdir } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

const screenshots = "artifacts/persona-narration";
test.use({ viewport: { width: 320, height: 780 } });
test.setTimeout(120_000);

test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
  await mkdir(screenshots, { recursive: true });
  await page.goto("/settings/personas", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("button", { name: "创建伙伴", exact: true }),
  ).toBeVisible({ timeout: 90_000 });
});

async function showEditorOptions(page: Page) {
  const dialog = page.getByRole("dialog");
  const details = dialog.locator("details.persona-options");
  if (
    !(await details.evaluate((element) => (element as HTMLDetailsElement).open))
  )
    await details.locator(":scope > summary").click();
  await expect(
    dialog.getByRole("switch", { name: "旁白描写", exact: true }),
  ).toHaveCount(0);
  await expect(dialog.getByText("旁白描写", { exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel("温度", { exact: false })).toBeVisible();
  return details;
}

async function showNarration(page: Page, name: string) {
  const id = await page.evaluate(async (personaName) => {
    const dbPath = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const persona = (await db.personas.toArray()).find(
      (item: { name: string }) => item.name === personaName,
    );
    if (!persona) throw new Error("伙伴不存在");
    const id = "narration-chat-" + persona.id;
    await db.conversations.put({
      id,
      kind: "private",
      personaId: persona.id,
      title: personaName,
      createdAt: Date.now(),
      lastMessageAt: Date.now(),
    });
    return id;
  }, name);
  await page.goto(`/chats/${id}/info`, { waitUntil: "domcontentloaded" });
  const toggle = page.getByRole("switch", { name: "旁白描写", exact: true });
  await expect(toggle).toBeVisible();
  await expect(page.locator('[aria-label="旁白设置"] p')).toHaveCount(0);
  return toggle;
}

async function expectNoOverflow(page: Page, toggle: Locator) {
  const viewport = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    documentWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth,
  }));
  expect(viewport.documentWidth).toBeLessThanOrEqual(viewport.width + 1);
  expect(viewport.bodyWidth).toBeLessThanOrEqual(viewport.width + 1);
  const card = page.locator('[aria-label="旁白设置"]');
  for (const element of [card, toggle]) {
    const bounds = await element.evaluate((node) => {
      const box = node.getBoundingClientRect();
      return {
        left: box.left,
        right: box.right,
        width: node.clientWidth,
        scrollWidth: node.scrollWidth,
      };
    });
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.right).toBeLessThanOrEqual(viewport.width + 1);
    expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.width + 1);
  }
}

async function save(page: Page) {
  await page.getByRole("button", { name: "保存伙伴", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function edit(page: Page, name: string) {
  await page.getByRole("button", { name: `编辑${name}`, exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "编辑 AI 伙伴", exact: true }),
  ).toBeVisible();
  return showEditorOptions(page);
}

async function savedNarration(page: Page, name: string) {
  return page.evaluate(async (personaName) => {
    const dbPath = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const persona = (await db.personas.toArray()).find(
      (item: { name: string }) => item.name === personaName,
    );
    return persona?.narrationEnabled;
  }, name);
}

test("320px 新伙伴旁白默认关闭，开启与关闭均保存，刷新后保持", async ({
  page,
}) => {
  const name = "旁白开关验收伙伴";
  await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
  await page.getByLabel("伙伴的名字", { exact: true }).fill(name);
  await showEditorOptions(page);
  await save(page);
  expect(await savedNarration(page, name)).toBe(false);
  let toggle = await showNarration(page, name);
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expectNoOverflow(page, toggle);
  await toggle.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: `${screenshots}/new-default-off-320.png`,
    fullPage: true,
  });

  // The native switch must also work with the keyboard.
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  expect(await savedNarration(page, name)).toBe(true);

  await page.reload({ waitUntil: "domcontentloaded" });
  toggle = page.getByRole("switch", { name: "旁白描写", exact: true });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expectNoOverflow(page, toggle);
  await toggle.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: `${screenshots}/saved-on-320.png`,
    fullPage: true,
  });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(await savedNarration(page, name)).toBe(false);

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
});

test("旧入口移除后编辑保留最新旁白设置，聊天信息开关只影响当前伙伴", async ({
  page,
}) => {
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts";
    const storePath = "/src/stores/workspace.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    const now = Date.now();
    const persona = {
      avatar: "旁",
      description: "",
      systemPrompt: "自然聊天。",
      connectionId: "",
      model: "",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: true,
      createdAt: now,
      updatedAt: now,
    };
    // Bypass save-time defaults to reproduce a record from an older version.
    await db.personas.bulkPut([
      { ...persona, id: "legacy-narration", name: "旧版旁白伙伴" },
      {
        ...persona,
        id: "other-narration",
        name: "另一位旁白伙伴",
        narrationEnabled: true,
      },
    ]);
    await useWorkspaceStore().refresh();
  });
  expect(await savedNarration(page, "旧版旁白伙伴")).toBeUndefined();
  // Saving another editor field must retain the latest narration state,
  // including a change made after the editor was opened.
  await edit(page, "另一位旁白伙伴");
  await page.getByLabel("伙伴的名字", { exact: true }).fill("另一位旁白伙伴");
  await save(page);
  expect(await savedNarration(page, "另一位旁白伙伴")).toBe(true);
  await edit(page, "旧版旁白伙伴");
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    await db.personas.update("legacy-narration", { narrationEnabled: true });
  });
  await save(page);
  expect(await savedNarration(page, "旧版旁白伙伴")).toBe(true);
  let toggle = await showNarration(page, "旧版旁白伙伴");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expectNoOverflow(page, toggle);
  await toggle.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: `${screenshots}/legacy-default-off-320.png`,
    fullPage: true,
  });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  expect(await savedNarration(page, "旧版旁白伙伴")).toBe(true);
  expect(await savedNarration(page, "另一位旁白伙伴")).toBe(true);

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(await savedNarration(page, "旧版旁白伙伴")).toBe(false);
  expect(await savedNarration(page, "另一位旁白伙伴")).toBe(true);

  toggle = await showNarration(page, "另一位旁白伙伴");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
});
