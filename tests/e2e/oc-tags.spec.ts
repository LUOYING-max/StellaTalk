import { mkdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { OC_TAGS } from "../../src/data/oc-tags";
import { mockWorkspaceAccount } from "./workspace-account";

test.use({ isMobile: true, hasTouch: true });

const chosenNames = ["治愈系", "傲娇", "赤狐人格", "赤狐娘"];
const chosen = chosenNames.map((name) =>
  OC_TAGS.find((tag) => tag.name === name)!,
);
const fox = chosen.find((tag) => tag.name === "赤狐人格")!;
const library = (page: Page) => page.locator(".oc-tag-library");
const editor = (page: Page) =>
  page.getByRole("region", { name: "编辑性格", exact: true });

async function openPersonality(page: Page) {
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "编辑性格", exact: true })
    .click();
  await expect(editor(page)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel("角色提示词", { exact: true })).toBeVisible();
}

async function expandLibrary(page: Page) {
  await library(page)
    .getByRole("button", { name: "选择 OC 标签", exact: true })
    .click();
  const card = page.getByRole("dialog", { name: "OC 标签库", exact: true });
  await expect(card).toBeVisible();
  return card;
}

async function applyLibrary(page: Page) {
  const card = page.getByRole("dialog", { name: "OC 标签库", exact: true });
  await card.getByRole("button", { name: /^应用 \d+ 个标签$/ }).click();
  await expect(card).toHaveCount(0);
}

async function expectNoOverflow(page: Page) {
  const result = await page.evaluate(() => {
    const root = document.documentElement;
    const details =
      document.querySelector(".oc-picker")?.closest(".dialog") ||
      document.querySelector(".oc-tag-library")!;
    const box = details.getBoundingClientRect();
    const viewport = root.clientWidth;
    return {
      documentOverflow: root.scrollWidth - viewport,
      left: box.left,
      right: box.right,
      viewport,
      childOverflow: [
        ...details.querySelectorAll(
          ".oc-categories, .oc-tag-options, .oc-definition",
        ),
      ]
        .filter((element) => element.getBoundingClientRect().height > 0)
        .map((element) => element.scrollWidth - element.clientWidth),
    };
  });
  expect(result.documentOverflow).toBeLessThanOrEqual(1);
  expect(result.left).toBeGreaterThanOrEqual(0);
  expect(result.right).toBeLessThanOrEqual(result.viewport + 1);
  for (const overflow of result.childOverflow)
    expect(overflow).toBeLessThanOrEqual(1);
}

async function storedPersona(page: Page, name: string) {
  return page.evaluate(async (target) => {
    const path = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ path);
    const values = await db.personas.toArray();
    const persona = values.find(
      (value: { name: string }) => value.name === target,
    );
    return persona
      ? { id: persona.id as string, prompt: persona.systemPrompt as string }
      : null;
  }, name);
}

async function openExisting(page: Page, name: string) {
  await page.getByRole("button", { name: `编辑${name}`, exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await openPersonality(page);
}

test("选择层定义按需展开，鼠标移动不抢预览，键盘、取消和焦点返回正常", async ({
  page,
}) => {
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/personas", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
  await openPersonality(page);
  const card = await expandLibrary(page);
  const selected = card.getByRole("checkbox", { name: "治愈系", exact: true });
  // check() intentionally uses a mouse here to reproduce the real hover/layout race.
  await selected.check();
  const definition = card.locator(".oc-definition");
  await expect(selected).toBeChecked();
  await expect(definition.locator("strong")).toHaveText("治愈系");
  await card.getByRole("checkbox", { name: "怕生", exact: true }).hover();
  await expect(definition.locator("strong")).toHaveText("治愈系");
  await card.getByRole("checkbox", { name: "天然呆", exact: true }).focus();
  await expect(definition.locator("strong")).toHaveText("天然呆");
  await expect(selected).toBeChecked();
  await expect(
    card.getByRole("checkbox", { name: "怕生", exact: true }),
  ).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await expect(
    library(page).getByRole("button", { name: "选择 OC 标签", exact: true }),
  ).toBeFocused();
  const reopened = await expandLibrary(page);
  await expect(
    reopened.getByRole("checkbox", { name: "治愈系", exact: true }),
  ).not.toBeChecked();
  await reopened.getByRole("checkbox", { name: "腹黑", exact: true }).check();
  await reopened.getByRole("checkbox", { name: "天然黑", exact: true }).check();
  await reopened.locator(".oc-conflicts > summary").click();
  await expect(reopened.locator(".oc-conflicts")).toContainText(
    "有意盘算与无心捉弄",
  );
  await applyLibrary(page);
  await expect(library(page)).toContainText("已选 2");
  await expectNoOverflow(page);
});

for (const width of [390, 320]) {
  for (const theme of ["light", "dark"] as const) {
    test(`${width}px ${theme}：汐汐与 OC 四分类编辑、导出、保存重载及取消返回`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await mkdir("artifacts/personality-oc-refinement", { recursive: true });
      await mockWorkspaceAccount(page);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 780 });
      await page.goto("/settings/personas", { waitUntil: "domcontentloaded" });
      await expect(
        page.getByRole("button", { name: "创建伙伴", exact: true }),
      ).toBeVisible();
      await page.evaluate(async (theme) => {
        const path = "/src/stores/workspace.ts";
        const { useWorkspaceStore } = await import(/* @vite-ignore */ path);
        await useWorkspaceStore().setSettings({ theme });
      }, theme);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const name = `OC 标签验收 ${width} ${theme}`;
      await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
      await page
        .getByRole("dialog")
        .getByLabel("伙伴的名字", { exact: true })
        .fill(name);
      await openPersonality(page);

      // Both optional libraries open from compact entries in the document editor.
      await expect(page.locator(".oc-picker")).toHaveCount(0);
      await expect(
        library(page).getByLabel("搜索 OC 标签", { exact: true }),
      ).not.toBeVisible();
      const presets = page.locator(".personality-presets");
      await presets
        .getByRole("button", { name: "选择基础性格", exact: true })
        .tap();
      const presetDialog = page.getByRole("dialog", {
        name: "基础性格",
        exact: true,
      });
      await presetDialog
        .getByRole("radio", { name: "汐汐", exact: true })
        .check();
      await presetDialog
        .getByRole("button", { name: "应用汐汐", exact: true })
        .tap();
      const basePrompt = await page
        .getByLabel("角色提示词", { exact: true })
        .inputValue();
      expect(basePrompt.length).toBeGreaterThan(500);
      expect(basePrompt).toContain("汐汐");
      await expect(presetDialog).toHaveCount(0);
      await expectNoOverflow(page);
      await page.evaluate(() => window.getSelection()?.removeAllRanges());
      // End the preceding summary's transient mobile tap highlight before capture.
      await page.getByRole("heading", { name: "性格", exact: true }).tap();
      await page.screenshot({
        path: `artifacts/personality-oc-refinement/${theme}-${width}-editor.png`,
        fullPage: true,
      });

      const card = await expandLibrary(page);
      const categories = card.getByRole("group", {
        name: "OC 标签分类",
        exact: true,
      });
      await expect(categories.getByRole("button")).toHaveCount(4);
      for (const [category, tag] of [
        ["性格标签", "治愈系"],
        ["Dere 系列", "傲娇"],
        ["人格化兽塑", "赤狐人格"],
        ["幻想种族", "赤狐娘"],
      ]) {
        await categories
          .getByRole("button", { name: category, exact: true })
          .tap();
        const checkbox = card.getByRole("checkbox", { name: tag, exact: true });
        await checkbox.tap();
        await expect(checkbox).toBeChecked();
        const definition = card.locator(".oc-definition");
        await expect(definition.locator("strong")).toHaveText(tag!);
        if (tag === "赤狐人格") {
          await definition.locator("summary").click();
          await expect(definition.locator("dt")).toHaveText([
            "表层性格",
            "专属萌癖",
            "吃醋人格",
            "隐藏阴暗",
            "人格缺陷",
          ]);
          await expect(definition.locator("dd")).toHaveText(
            Object.values(fox.facets!),
          );
          await expectNoOverflow(page);
          await definition.scrollIntoViewIfNeeded();
          await page.screenshot({
            path: `artifacts/personality-oc-refinement/${theme}-${width}-five-facets.png`,
            fullPage: true,
          });
        }
      }
      await expect(card.locator(".oc-results-heading button")).toContainText(
        "已选 4",
      );
      await page.screenshot({
        path: `artifacts/personality-oc-refinement/${theme}-${width}-picker.png`,
        fullPage: true,
      });
      await applyLibrary(page);
      await expect(library(page).locator(".oc-library-entry")).toContainText(
        "已选 4",
      );
      await expect(page.getByLabel("角色提示词", { exact: true })).toHaveValue(
        basePrompt,
      );
      expect(
        await page.getByLabel("角色提示词", { exact: true }).inputValue(),
      ).not.toContain("stellatalk:oc-tags:");

      // Personality Markdown retains the complete OC definitions for reimport.
      const downloading = page.waitForEvent("download");
      await page.getByRole("button", { name: "导出性格", exact: true }).click();
      const download = await downloading;
      expect(download.suggestedFilename()).toBe(`${name}-性格.md`);
      const stream = await download.createReadStream();
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      const exported = Buffer.concat(chunks).toString("utf8");
      expect(exported.startsWith(basePrompt)).toBe(true);
      expect(exported).toContain("stellatalk:oc-tags:");
      for (const tag of chosen) expect(exported).toContain(tag.description);
      expect(await storedPersona(page, name)).toBeNull();
      await library(page).scrollIntoViewIfNeeded();
      await page.screenshot({
        path: `artifacts/personality-oc-refinement/${theme}-${width}-selected.png`,
        fullPage: true,
      });

      await editor(page)
        .getByRole("button", { name: "完成", exact: true })
        .click();
      const parent = page.getByRole("dialog");
      await expect(parent).toBeVisible();
      await expect(
        parent.getByRole("button", { name: "编辑性格", exact: true }),
      ).not.toContainText("<!--");
      expect(await storedPersona(page, name)).toBeNull();
      await page.screenshot({
        path: `artifacts/personality-oc-refinement/${theme}-${width}-parent-cards.png`,
        fullPage: true,
      });
      expect(
        await parent
          .locator("#persona-form")
          .evaluate((form: HTMLFormElement) => form.checkValidity()),
        "预设的温度必须通过浏览器原生表单校验，父保存才会提交",
      ).toBe(true);
      const persisted = page.waitForResponse(
        (response) =>
          response.request().method() === "PUT" &&
          response.url().includes("/me/vault/persona/"),
        { timeout: 15_000 },
      );
      await parent
        .getByRole("button", { name: "保存伙伴", exact: true })
        .click();
      expect((await persisted).status()).toBe(200);
      await expect(parent).toHaveCount(0);
      await expect
        .poll(() => storedPersona(page, name))
        .toMatchObject({ prompt: exported });

      await page.goto("/chats");
      await page.goto("/settings/personas");
      await page.reload({ waitUntil: "domcontentloaded" });
      await openExisting(page, name);
      await expect(page.locator(".oc-picker")).toHaveCount(0);
      await expect(library(page).locator(".oc-library-entry")).toContainText(
        "已选 4",
      );
      await expect(page.getByLabel("角色提示词", { exact: true })).toHaveValue(
        basePrompt,
      );
      const restored = await expandLibrary(page);
      await restored.getByLabel("搜索 OC 标签", { exact: true }).fill("赤狐");
      await expect(
        restored.getByRole("checkbox", { name: "赤狐人格", exact: true }),
      ).toBeChecked();
      await expect(
        restored.getByRole("checkbox", { name: "赤狐娘", exact: true }),
      ).toBeChecked();
      await restored
        .getByRole("checkbox", { name: "赤狐人格", exact: true })
        .tap();
      await applyLibrary(page);
      await page
        .getByLabel("角色提示词", { exact: true })
        .fill("取消后不应保存的正文");
      await editor(page)
        .getByRole("button", { name: "取消", exact: true })
        .click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await openPersonality(page);
      await expect(page.getByLabel("角色提示词", { exact: true })).toHaveValue(
        basePrompt,
      );
      await expect(library(page).locator(".oc-library-entry")).toContainText(
        "已选 4",
      );

      // Browser Back has the same cancellation semantics as the explicit Cancel button.
      const backDraft = await expandLibrary(page);
      await backDraft
        .getByRole("button", { name: "清空标签", exact: true })
        .click();
      await applyLibrary(page);
      await page
        .getByLabel("角色提示词", { exact: true })
        .fill("浏览器返回后不应保存");
      await page.goBack();
      await expect(page.getByRole("dialog")).toBeVisible();
      await openPersonality(page);
      await expect(page.getByLabel("角色提示词", { exact: true })).toHaveValue(
        basePrompt,
      );
      await expect(library(page).locator(".oc-library-entry")).toContainText(
        "已选 4",
      );

      // Done changes only the parent draft; cancelling the parent still discards it.
      const parentDraft = await expandLibrary(page);
      await parentDraft
        .getByRole("button", { name: "清空标签", exact: true })
        .click();
      await applyLibrary(page);
      await editor(page)
        .getByRole("button", { name: "完成", exact: true })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "取消", exact: true })
        .click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect((await storedPersona(page, name))?.prompt).toBe(exported);
      await openExisting(page, name);
      await expect(library(page).locator(".oc-library-entry")).toContainText(
        "已选 4",
      );
      await expectNoOverflow(page);
      expect(errors).toEqual([]);
    });
  }
}
