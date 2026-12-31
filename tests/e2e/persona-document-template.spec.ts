import { mkdir, readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

const screenshots = "artifacts/persona-document-template";
const draftName = "保留的伙伴名字";
const initial = {
  memory: "原有记忆：我们在樱花树下见过面。",
  systemPrompt: "原有性格：表达自然，保留这段内容。",
};
const targets = [
  {
    value: "memory",
    label: "记忆",
    editor: "长期记忆",
    input: "长期记忆",
    heading: "# 长期记忆",
    placeholder: "【填写希望伙伴如何称呼你】",
    replacement: "小樱",
  },
  {
    value: "systemPrompt",
    label: "性格",
    editor: "性格",
    input: "角色提示词",
    heading: "# 伙伴性格设定",
    placeholder: "【填写名字】",
    replacement: "模板伙伴",
  },
] as const;
type Target = (typeof targets)[number];

test.use({ viewport: { width: 320, height: 780 } });
test.setTimeout(120_000);

test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
  await mkdir(screenshots, { recursive: true });
});

function personaDialog(page: Page) {
  return page.getByRole("dialog", { name: "添加 AI", exact: true });
}

async function openDocument(page: Page, target: Target) {
  await personaDialog(page)
    .getByRole("tab", { name: target.label, exact: true })
    .click();
  const menu = personaDialog(page).locator(".persona-document-menu");
  if (await menu.evaluate((element) => (element as HTMLDetailsElement).open))
    await menu.locator(":scope > summary").click();
  await personaDialog(page)
    .getByRole("button", { name: `编辑${target.editor}`, exact: true })
    .click();
  const editor = page.locator(".persona-document-page");
  await expect(editor).toBeVisible();
  await expect(personaDialog(page)).toHaveCount(0);
  return editor;
}

async function completeDocument(page: Page) {
  await page
    .locator(".document-heading")
    .getByRole("button", { name: "完成", exact: true })
    .click();
  await expect(page.locator(".persona-document-page")).toHaveCount(0);
  await expect(personaDialog(page)).toBeVisible();
}

async function createDraft(page: Page) {
  await page.goto("/settings/personas", { waitUntil: "domcontentloaded" });
  const create = page.getByRole("button", { name: "创建伙伴", exact: true });
  await expect(create).toBeVisible({ timeout: 90_000 });
  await create.click();
  await personaDialog(page)
    .getByLabel("伙伴的名字", { exact: true })
    .fill(draftName);
  for (const target of targets) {
    const editor = await openDocument(page, target);
    await editor
      .getByLabel(target.input, { exact: true })
      .fill(initial[target.value]);
    await completeDocument(page);
  }
}

async function expectGuide(scope: Locator) {
  await expect(scope.getByLabel("文档导入说明", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    scope.locator(".template-introduction, .import-formats"),
  ).toHaveCount(0);
  const downloads = scope.locator(".memory-download-actions");
  await expect(downloads.locator(".memory-template-download")).toBeVisible();
  await expect(
    downloads.getByRole("button", { name: /^导出(性格|记忆)$/, exact: true }),
  ).toBeVisible();
}

async function expectNoOverflow(page: Page, scope: Locator) {
  const root = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth,
  }));
  expect(root.scrollWidth).toBeLessThanOrEqual(root.width + 1);
  expect(root.bodyWidth).toBeLessThanOrEqual(root.width + 1);
  for (const section of [
    scope,
    scope.locator(".memory-toolbar"),
    scope.locator(".memory-download-actions"),
  ]) {
    const box = await section.evaluate((element) => ({
      width: element.clientWidth,
      scrollWidth: element.scrollWidth,
      left: element.getBoundingClientRect().left,
      right: element.getBoundingClientRect().right,
    }));
    expect(box.scrollWidth).toBeLessThanOrEqual(box.width + 1);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(root.width + 1);
  }
}

async function downloadTemplate(page: Page, scope: Locator, target: Target) {
  const button = scope.getByRole("button", {
    name: `下载${target.label}模板`,
    exact: true,
  });
  await button.scrollIntoViewIfNeeded();
  const pendingDownload = page.waitForEvent("download");
  await button.click();
  const download = await pendingDownload;
  expect(download.suggestedFilename()).toBe(`樱绊-${target.label}模板.md`);
  const path = await download.path();
  expect(path).not.toBeNull();
  const bytes = await readFile(path!);
  expect(bytes.length).toBeLessThanOrEqual(1024 * 1024);
  const original = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  expect(original).toContain(target.heading);
  expect(original).toContain(target.placeholder);
  expect(original).not.toContain(draftName);
  const edited = original.replace(target.placeholder, target.replacement);
  return {
    name: download.suggestedFilename(),
    mimeType: "text/markdown",
    buffer: Buffer.from(edited, "utf8"),
    expected: edited
      .replace(/^\uFEFF/, "")
      .replace(/\r\n?/g, "\n")
      .trim(),
  };
}

async function expectDraft(page: Page, values: typeof initial) {
  await expect(
    personaDialog(page).getByLabel("伙伴的名字", { exact: true }),
  ).toHaveValue(draftName);
  for (const target of targets) {
    const editor = await openDocument(page, target);
    await expect(editor.getByLabel(target.input, { exact: true })).toHaveValue(
      values[target.value],
    );
    await completeDocument(page);
  }
  const count = await page.evaluate(async () => {
    const path = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ path);
    return db.personas.count();
  });
  expect(count).toBe(0);
}

for (const target of targets) {
  test(`320px 添加伙伴：下载${target.label}模板后填写并导入到指定字段`, async ({
    page,
  }) => {
    await createDraft(page);
    const dialog = personaDialog(page);
    await dialog.getByRole("tab", { name: target.label, exact: true }).click();
    await dialog.locator(".persona-document-menu > summary").click();
    await expect(dialog.getByLabel("文档导入目标")).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: `导入${target.label}`, exact: true }),
    ).toBeVisible();
    await expectGuide(dialog);
    const before = await dialog
      .locator(".persona-document-excerpt")
      .allTextContents();
    expect(before).toHaveLength(2);
    const template = await downloadTemplate(page, dialog, target);
    await expect(dialog.getByLabel("伙伴的名字", { exact: true })).toHaveValue(
      draftName,
    );
    expect(
      await dialog.locator(".persona-document-excerpt").allTextContents(),
    ).toEqual(before);
    await expectNoOverflow(page, dialog);
    await page.screenshot({
      path: `${screenshots}/dialog-${target.value}-320.png`,
      fullPage: true,
    });

    await dialog.getByLabel("本地记忆文档", { exact: true }).setInputFiles({
      name: template.name,
      mimeType: template.mimeType,
      buffer: template.buffer,
    });
    await expect(
      dialog.locator(
        target.value === "memory"
          ? ".memory-details .persona-document-excerpt"
          : ".personality-details .persona-document-excerpt",
      ),
    ).toContainText(target.replacement);
    await expectDraft(page, {
      ...initial,
      [target.value]: `${initial[target.value]}\n\n${template.expected}`,
    });
  });

  test(`320px 独立${target.editor}页：模板下载不改变草稿，重新导入保留已有内容`, async ({
    page,
  }) => {
    await createDraft(page);
    const editor = await openDocument(page, target);
    await expectGuide(editor);
    await expect(editor.getByLabel("文档导入目标")).toHaveCount(0);
    await expect(
      editor.getByRole("button", { name: `导入${target.label}`, exact: true }),
    ).toBeVisible();
    const template = await downloadTemplate(page, editor, target);
    await expect(editor.getByLabel(target.input, { exact: true })).toHaveValue(
      initial[target.value],
    );
    await expectNoOverflow(page, editor);
    await page.screenshot({
      path: `${screenshots}/editor-${target.value}-320.png`,
      fullPage: true,
    });

    await editor.getByLabel("本地记忆文档", { exact: true }).setInputFiles({
      name: template.name,
      mimeType: template.mimeType,
      buffer: template.buffer,
    });
    const expected = `${initial[target.value]}\n\n${template.expected}`;
    await expect(editor.getByLabel(target.input, { exact: true })).toHaveValue(
      expected,
    );
    await completeDocument(page);
    await expectDraft(page, { ...initial, [target.value]: expected });
  });
}

for (const width of [390, 1280]) {
  test(`${width}px 性格与记忆工具栏：模板与导出并排、无说明卡片且无溢出`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 });
    await createDraft(page);
    for (const target of targets) {
      const editor = await openDocument(page, target);
      await expectGuide(editor);
      await downloadTemplate(page, editor, target);
      await expect(
        editor.getByLabel(target.input, { exact: true }),
      ).toHaveValue(initial[target.value]);
      const downloads = editor.locator(".memory-download-actions");
      const exportButton = downloads.getByRole("button", {
        name: `导出${target.label}`,
        exact: true,
      });
      const templateButton = downloads.getByRole("button", {
        name: `下载${target.label}模板`,
        exact: true,
      });
      const exportBounds = await exportButton.boundingBox();
      const templateBounds = await templateButton.boundingBox();
      expect(exportBounds).not.toBeNull();
      expect(templateBounds).not.toBeNull();
      expect(Math.abs(exportBounds!.y - templateBounds!.y)).toBeLessThanOrEqual(
        1,
      );
      expect(templateBounds!.x).toBeGreaterThan(exportBounds!.x);
      await expectNoOverflow(page, editor);
      await page.screenshot({
        path: `${screenshots}/editor-${target.value}-${width}.png`,
        fullPage: true,
      });
      await completeDocument(page);
    }
  });
}

for (const target of targets) {
  test(`320px ${target.label}单项导入导出：Markdown保留草稿，旧JSON只替换当前项`, async ({
    page,
  }) => {
    await createDraft(page);
    const dialog = personaDialog(page);
    const other = target.value === "memory" ? "systemPrompt" : "memory";
    const exportCurrent = async (scope: Locator, expected: string) => {
      const button = scope.getByRole("button", {
        name: `导出${target.label}`,
        exact: true,
      });
      await expect(button).toHaveAttribute("title", `导出${target.label}`);
      const pending = page.waitForEvent("download");
      await button.click();
      const download = await pending;
      expect(download.suggestedFilename()).toBe(
        `${draftName}-${target.label}.md`,
      );
      const content = await readFile((await download.path())!, "utf8");
      expect(content).toBe(expected);
      expect(content).not.toContain(initial[other]);
    };
    await dialog.getByRole("tab", { name: target.label, exact: true }).click();
    await dialog.locator(".persona-document-menu > summary").click();
    await expect(
      dialog.getByRole("button", { name: `导入${target.label}`, exact: true }),
    ).toBeVisible();
    await exportCurrent(dialog, initial[target.value]);
    const editor = await openDocument(page, target);
    const unsaved = `${initial[target.value]}\n\n尚未完成的${target.label}补充。`;
    await editor.getByLabel(target.input, { exact: true }).fill(unsaved);
    await expect(
      editor.getByRole("button", { name: `导入${target.label}`, exact: true }),
    ).toBeVisible();
    await exportCurrent(editor, unsaved);
    await page.screenshot({
      path: `${screenshots}/editor-${target.value}-export-320.png`,
    });
    await editor.getByRole("button", { name: "取消", exact: true }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("tab", { name: target.label, exact: true }).click();
    await dialog.locator(".persona-document-menu > summary").click();
    const imported = {
      format: "stellatalk.persona",
      version: 1,
      name: "不应覆盖名字",
      description: "不应覆盖介绍",
      systemPrompt: "旧JSON带来的性格正文",
      memory: "旧JSON带来的记忆正文",
    };
    await dialog.getByLabel("本地记忆文档", { exact: true }).setInputFiles({
      name: "legacy-persona.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(imported), "utf8"),
    });
    await expect(dialog.getByLabel("伙伴的名字", { exact: true })).toHaveValue(
      draftName,
    );
    await expectDraft(page, {
      ...initial,
      [target.value]: imported[target.value],
    });
  });
}
