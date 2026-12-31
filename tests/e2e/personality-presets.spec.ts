import { mkdir, readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

const screenshots = "artifacts/personality-presets";
const sourcePath = "src/assets/personalities/female/12-电竞竞技-野王的双排.txt";
const presetDialog = (page: Page) =>
  page.getByRole("dialog", { name: "基础性格", exact: true });
const personaDialog = (page: Page) =>
  page.getByRole("dialog", { name: /^(添加 AI|编辑 AI 伙伴)$/ });

async function openPicker(page: Page) {
  await page.getByRole("button", { name: "选择基础性格", exact: true }).click();
  const picker = presetDialog(page);
  await expect(picker).toBeVisible();
  return picker;
}
async function female(picker: Locator) {
  await picker.getByRole("button", { name: /^女频/ }).click();
}
async function expectFit(page: Page, dialog: Locator) {
  const viewport = page.viewportSize()!;
  const bounds = await dialog.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height + 1);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
  for (const element of [
    dialog.locator(".dialog-body"),
    dialog.locator(".personality-categories"),
    dialog.locator(".personality-options"),
  ]) {
    if (await element.count())
      expect(
        await element.evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(1);
  }
  await expect(dialog.getByRole("button", { name: /^应用/ })).toBeInViewport();
}
async function finishDocument(page: Page) {
  await page
    .locator(".document-heading")
    .getByRole("button", { name: "完成", exact: true })
    .click();
  await expect(personaDialog(page)).toBeVisible();
}

for (const viewport of [
  { width: 320, height: 780, theme: "light" },
  { width: 390, height: 844, theme: "dark" },
  { width: 1280, height: 900, theme: "light" },
] as const) {
  test(`${viewport.width}px 基础性格弹窗：男女频筛选、取消、应用及重载保留身份与OC`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await mockWorkspaceAccount(page);
    await page.setViewportSize(viewport);
    await mkdir(screenshots, { recursive: true });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/settings/personas", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("button", { name: "创建伙伴", exact: true }),
    ).toBeVisible();
    await page.evaluate(async (theme) => {
      const path = "/src/stores/workspace.ts";
      const { useWorkspaceStore } = await import(/* @vite-ignore */ path);
      await useWorkspaceStore().setSettings({ theme });
    }, viewport.theme);
    await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
    const name = `保留名字 ${viewport.width}`;
    await personaDialog(page)
      .getByLabel("伙伴的名字", { exact: true })
      .fill(name);
    const avatar = await personaDialog(page)
      .locator(".persona-identity img")
      .getAttribute("src");
    await personaDialog(page)
      .getByRole("tab", { name: "记忆", exact: true })
      .click();
    await personaDialog(page)
      .getByRole("button", { name: "编辑长期记忆", exact: true })
      .click();
    await page.getByLabel("长期记忆", { exact: true }).fill("保持原有共同记忆");
    await finishDocument(page);
    await personaDialog(page)
      .getByRole("tab", { name: "性格", exact: true })
      .click();
    await personaDialog(page)
      .getByRole("button", { name: "编辑性格", exact: true })
      .click();
    const prompt = page.getByLabel("角色提示词", { exact: true });
    await prompt.fill("这是当前自写性格，取消预设时保留。");
    await page
      .getByRole("button", { name: "选择 OC 标签", exact: true })
      .click();
    const oc = page.getByRole("dialog", { name: "OC 标签库", exact: true });
    await oc.getByRole("checkbox", { name: "三无", exact: true }).check();
    await oc
      .getByRole("button", { name: "应用 1 个标签", exact: true })
      .click();

    let picker = await openPicker(page);
    await expect(picker.locator('input[type="search"]')).toHaveCount(0);
    await expect(picker.locator(".personality-choice")).toHaveCount(7);
    await expectFit(page, picker);
    await page.screenshot({
      path: `${screenshots}/${viewport.width}-male.png`,
      fullPage: true,
    });
    await female(picker);
    await expect(picker.locator(".personality-choice")).toHaveCount(15);
    await expectFit(page, picker);
    await page.screenshot({
      path: `${screenshots}/${viewport.width}-female.png`,
      fullPage: true,
    });
    await picker.getByRole("button", { name: "校园青春", exact: true }).click();
    await expect(picker.locator(".personality-choice")).toHaveCount(1);
    await expect(
      picker.getByRole("radio", { name: "闻野", exact: true }),
    ).toBeVisible();
    await picker.getByRole("button", { name: "全部", exact: true }).click();
    await expect(picker.locator(".personality-choice")).toHaveCount(15);
    await picker.getByRole("button", { name: "现代日常", exact: true }).click();
    await picker.getByRole("radio", { name: "秦野", exact: true }).check();
    await expect(prompt).toHaveValue("这是当前自写性格，取消预设时保留。");
    await picker.getByRole("button", { name: "取消", exact: true }).click();
    await expect(prompt).toHaveValue("这是当前自写性格，取消预设时保留。");
    await expect(
      page.getByRole("button", { name: "选择基础性格", exact: true }),
    ).toBeFocused();

    picker = await openPicker(page);
    await expect(
      picker.getByRole("radio", { name: "自定义", exact: true }),
    ).toBeChecked();
    await female(picker);
    await picker.getByRole("button", { name: "现代日常", exact: true }).click();
    await picker.getByRole("radio", { name: "宋辞", exact: true }).check();
    await picker.locator(".personality-preview summary").click();
    await expect(picker.locator(".personality-preview p")).toContainText(
      "〔你的设定〕",
    );
    await expectFit(page, picker);
    await page.screenshot({
      path: `${screenshots}/${viewport.width}-preview.png`,
      fullPage: true,
    });
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);
    await expect(prompt).toHaveValue("这是当前自写性格，取消预设时保留。");

    picker = await openPicker(page);
    await female(picker);
    await picker.getByRole("button", { name: "现代日常", exact: true }).click();
    await picker.getByRole("radio", { name: "秦野", exact: true }).check();
    await picker.getByRole("button", { name: "应用秦野", exact: true }).click();
    const source = await readFile(sourcePath, "utf8");
    await expect(prompt).toHaveValue(source.replace(/\r\n/g, "\n"));
    await expect(
      page.getByRole("button", { name: "移除三无标签", exact: true }),
    ).toBeVisible();
    picker = await openPicker(page);
    await expect(picker.getByRole("button", { name: /^女频/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await picker.getByRole("radio", { name: "自定义", exact: true }).check();
    await picker
      .getByRole("button", { name: "应用自定义", exact: true })
      .click();
    await expect(prompt).toBeFocused();
    await expect(prompt).toHaveValue(source.replace(/\r\n/g, "\n"));
    await finishDocument(page);
    await expect(
      personaDialog(page).getByLabel("伙伴的名字", { exact: true }),
    ).toHaveValue(name);
    await expect(
      personaDialog(page).locator(".persona-identity img"),
    ).toHaveAttribute("src", avatar!);
    await expect(personaDialog(page).locator(".memory-details")).toContainText(
      "保持原有共同记忆",
    );
    await personaDialog(page)
      .getByRole("button", { name: "保存伙伴", exact: true })
      .click();
    await expect(personaDialog(page)).toHaveCount(0);
    const saved = await page.evaluate(async (name) => {
      const path = "/src/data/db/index.ts";
      const { db } = await import(/* @vite-ignore */ path);
      const records = await db.personas.toArray();
      return records.find((record: { name: string }) => record.name === name);
    }, name);
    expect(saved).toMatchObject({
      name,
      avatar,
      memory: "保持原有共同记忆",
      temperature: 0.8,
    });
    expect(saved.systemPrompt).toContain(source);
    expect(saved.systemPrompt).toContain("personality-sanwu");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page
      .getByRole("button", { name: `编辑${name}`, exact: true })
      .click();
    await personaDialog(page)
      .getByRole("tab", { name: "性格", exact: true })
      .click();
    await personaDialog(page)
      .getByRole("button", { name: "编辑性格", exact: true })
      .click();
    await expect(prompt).toHaveValue(source.replace(/\r\n/g, "\n"));
    await expect(
      page.getByRole("button", { name: "选择基础性格", exact: true }),
    ).toContainText("秦野");
    await expect(
      page.getByRole("button", { name: "移除三无标签", exact: true }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
}
