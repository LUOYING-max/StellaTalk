import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

const originalMemory = "我们在一个晴天相遇，约好周末去看海。";
const editedPersonality = "修改后的性格正文，保留到伙伴草稿。";
const editedMemory = "我们约好下次一起看日出，也记得对方喜欢温热的茶。";

for (const [width, theme, layoutSize] of [
  [320, "light", "standard"],
  [390, "light", "standard"],
  [390, "dark", "standard"],
  [390, "light", "comfortable"],
  [1280, "light", "standard"],
] as const) {
  test(`${width}px ${theme} ${layoutSize}：伙伴设置分组、文档编辑与草稿保存`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await mockWorkspaceAccount(page);
    await page.setViewportSize({ width, height: width === 320 ? 780 : 844 });
    await page.goto("/settings/personas", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("button", { name: "创建伙伴", exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    await page.evaluate(
      async ({ theme, layoutSize, originalMemory }) => {
        const dbPath = "/src/data/db/index.ts";
        const storePath = "/src/stores/workspace.ts";
        const { db } = await import(/* @vite-ignore */ dbPath);
        const { useWorkspaceStore } = await import(
          /* @vite-ignore */ storePath
        );
        const now = Date.now();
        await db.personas.put({
          id: "layout-persona",
          name: "灵感",
          avatar: "灵",
          description: "陪你记录生活",
          systemPrompt:
            "# 核心身份\n你是灵感，喜欢生活里的新鲜事。\n\n# 性格与日常\n表达自然，认真倾听，也会分享自己的想法。\n\n# 说话方式\n简洁、温和，有自己的节奏。",
          memory: originalMemory,
          connectionId: "",
          model: "",
          temperature: 0.7,
          maxOutputTokens: 0,
          memoryEnabled: true,
          createdAt: now,
          updatedAt: now,
        });
        await useWorkspaceStore().setSettings({ theme, layoutSize });
        await useWorkspaceStore().refresh();
      },
      { theme, layoutSize, originalMemory },
    );
    await page.getByRole("button", { name: "编辑灵感", exact: true }).click();
    const dialog = page.getByRole("dialog", {
      name: "编辑 AI 伙伴",
      exact: true,
    });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("伙伴的名字", { exact: true })).toHaveValue(
      "灵感",
    );
    await expect(
      dialog.getByRole("switch", { name: "每日自动记忆", exact: true }),
    ).toBeVisible();
    const assertBounds = async (selector: string) => {
      const bounds = await page.locator(selector).evaluate((element) => {
        const box = element.getBoundingClientRect();
        return {
          left: box.left,
          right: box.right,
          overflow: element.scrollWidth - element.clientWidth,
          documentOverflow:
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        };
      });
      expect(bounds.left).toBeGreaterThanOrEqual(0);
      expect(bounds.right).toBeLessThanOrEqual(width + 1);
      expect(bounds.overflow).toBeLessThanOrEqual(1);
      expect(bounds.documentOverflow).toBeLessThanOrEqual(1);
    };
    await assertBounds(".dialog-settings");
    await assertBounds(".persona-documents");
    await mkdir("artifacts/persona-settings-layout", { recursive: true });
    const prefix = `artifacts/persona-settings-layout/${width}-${theme}-${layoutSize}`;
    const personalityTab = dialog.getByRole("tab", {
      name: "性格",
      exact: true,
    });
    const memoryTab = dialog.getByRole("tab", { name: "记忆", exact: true });
    const personalityPanel = dialog.locator("#persona-personality-preview");
    const memoryPanel = dialog.locator("#persona-memory-preview");
    await expect(
      dialog.getByRole("tablist", { name: "伙伴文档", exact: true }),
    ).toBeVisible();
    await expect(personalityTab).toHaveAttribute("aria-selected", "true");
    await expect(personalityTab).toHaveAttribute("tabindex", "0");
    await expect(personalityPanel).toBeVisible();
    await expect(memoryPanel).toBeHidden();
    const identity = await dialog
      .locator(".persona-identity")
      .evaluate((element) => ({
        background: getComputedStyle(element).backgroundImage,
        avatar: element.querySelector(".user-avatar")!.getBoundingClientRect()
          .width,
      }));
    expect(identity.background).toContain("gradient");
    expect(identity.avatar).toBe(80);
    await expect(
      dialog.getByRole("button", { name: "保存伙伴", exact: true }),
    ).toBeInViewport();
    await page.screenshot({ path: `${prefix}-partner.png` });
    const menu = dialog.locator(".persona-document-menu");
    await menu.locator(":scope > summary").click();
    await expect(menu).toHaveAttribute("open", "");
    await page.screenshot({ path: `${prefix}-document-menu.png` });
    await assertBounds(".persona-document-tools");
    await assertBounds(".persona-form .memory-toolbar");
    for (const control of [
      menu.getByRole("button", { name: "导入性格", exact: true }),
      menu.getByRole("button", { name: "导出性格", exact: true }),
      menu.getByRole("button", { name: /下载.*模板/ }),
    ]) {
      await expect(control).toBeVisible();
      const box = await control.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeLessThanOrEqual(48);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    }
    await page.screenshot({ path: `${prefix}-document-menu.png` });
    await menu.locator(":scope > summary").press("Escape");
    await expect(menu).not.toHaveAttribute("open");
    await expect(dialog).toBeVisible();
    await menu.locator(":scope > summary").click();
    await memoryTab.click();
    await expect(menu).not.toHaveAttribute("open");
    await expect(memoryPanel).toBeVisible();
    await expect(personalityPanel).toBeHidden();
    await expect(
      dialog.getByRole("switch", { name: "每日自动记忆", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: `${prefix}-memory-tab.png` });
    await memoryTab.press("Home");
    await expect(personalityTab).toHaveAttribute("aria-selected", "true");
    await personalityTab.press("End");
    await expect(memoryTab).toHaveAttribute("aria-selected", "true");
    await expect(memoryTab).toHaveAttribute("tabindex", "0");
    await expect(memoryTab).toBeFocused();
    await memoryTab.press("ArrowLeft");
    await expect(personalityPanel).toBeVisible();
    await personalityTab.press("ArrowRight");
    await expect(memoryPanel).toBeVisible();
    await memoryTab.press("Home");
    await expect(personalityPanel).toBeVisible();
    await expect(memoryPanel).toBeHidden();
    await dialog.getByLabel("伙伴的名字", { exact: true }).fill("灵感草稿");
    await dialog.locator(".persona-options > summary").click();
    await dialog.locator(".persona-configuration").scrollIntoViewIfNeeded();
    const advancedBoxes = await Promise.all(
      ["#persona-model", "#persona-temperature"].map((selector) =>
        dialog.locator(selector).boundingBox(),
      ),
    );
    const [modelBox, temperatureBox] = advancedBoxes;
    expect(modelBox).not.toBeNull();
    expect(temperatureBox).not.toBeNull();
    expect(Math.abs(modelBox!.x - temperatureBox!.x)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(modelBox!.width - temperatureBox!.width),
    ).toBeLessThanOrEqual(1);
    expect(modelBox!.y + modelBox!.height).toBeLessThan(temperatureBox!.y);
    await expect(dialog.locator("#persona-model")).toBeInViewport();
    await expect(dialog.locator("#persona-temperature")).toBeInViewport();
    await expect(dialog.locator("#persona-temperature")).toHaveAttribute(
      "aria-describedby",
      "persona-temperature-help",
    );
    await expect(dialog.locator("#persona-temperature-help")).toHaveText(
      "较低时回答更稳定，较高时表达更多样。",
    );
    await expect(dialog.locator("#persona-temperature-help")).toBeInViewport();
    await expect(dialog.locator(".persona-options input")).toHaveCount(2);
    await expect(dialog.locator("#persona-tokens")).toHaveCount(0);
    await expect(dialog.getByLabel(/输出.*上限/)).toHaveCount(0);
    await dialog.locator("#persona-temperature").fill("0.85");
    await expect(
      dialog.getByRole("button", { name: "保存伙伴", exact: true }),
    ).toBeInViewport();
    await assertBounds(".persona-options");
    await page.screenshot({ path: `${prefix}-advanced.png` });
    await dialog.getByRole("button", { name: "编辑性格", exact: true }).click();
    const editor = page.getByRole("region", { name: "编辑性格", exact: true });
    await expect(editor).toBeVisible();
    await assertBounds(".persona-document-page");
    await assertBounds(".document-settings");
    await assertBounds(".document-footer .memory-toolbar");
    const prompt = page.getByLabel("角色提示词", { exact: true });
    const promptBounds = await prompt.boundingBox();
    expect(promptBounds!.height).toBeGreaterThanOrEqual(
      width <= 760 ? 280 : 340,
    );
    if (width <= 760) {
      const bottomNavCovered = await page
        .locator(".bottom-nav")
        .evaluate((nav) => {
          const box = nav.getBoundingClientRect();
          const point = document.elementFromPoint(
            box.left + box.width / 2,
            box.top + 8,
          );
          return !point || !nav.contains(point);
        });
      expect(bottomNavCovered).toBe(true);
    }
    await expect(
      editor.getByRole("button", { name: "完成", exact: true }),
    ).toBeInViewport();
    await expect(
      editor.getByRole("button", { name: "下载性格模板", exact: true }),
    ).toBeInViewport();
    await page.screenshot({ path: `${prefix}-personality.png` });
    await prompt.fill(editedPersonality);
    await editor.getByRole("button", { name: "完成", exact: true }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".personality-details")).toContainText(
      "修改后的性格正文",
    );
    await expect(dialog.getByLabel("伙伴的名字", { exact: true })).toHaveValue(
      "灵感草稿",
    );
    await memoryTab.click();
    await dialog
      .getByRole("button", { name: "编辑长期记忆", exact: true })
      .click();
    const memoryEditor = page.getByRole("region", {
      name: "编辑长期记忆",
      exact: true,
    });
    const memory = memoryEditor.getByLabel("长期记忆", { exact: true });
    await expect(memoryEditor).toBeVisible();
    await expect(memoryEditor.locator(".daily-memory-settings")).toHaveCount(0);
    await expect(
      memoryEditor.getByRole("switch", { name: "每日自动记忆", exact: true }),
    ).toHaveCount(0);
    await expect(memoryEditor.locator(".document-settings")).toHaveCount(0);
    await expect(memory).toBeEditable();
    await expect(memory).toHaveValue(originalMemory);
    await memory.fill("这段记忆将在取消时丢弃。");
    await memoryEditor
      .getByRole("button", { name: "取消", exact: true })
      .click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".memory-details")).toContainText(
      originalMemory,
    );
    await expect(dialog.locator(".personality-details")).toContainText(
      "修改后的性格正文",
    );
    await expect(dialog.getByLabel("伙伴的名字", { exact: true })).toHaveValue(
      "灵感草稿",
    );
    await memoryTab.click();
    await dialog
      .getByRole("button", { name: "编辑长期记忆", exact: true })
      .click();
    await expect(memory).toHaveValue(originalMemory);
    await memory.fill(editedMemory);
    await assertBounds(".persona-document-page");
    await assertBounds(".document-footer .memory-toolbar");
    const memoryBounds = await memory.boundingBox();
    expect(memoryBounds!.height).toBeGreaterThanOrEqual(340);
    await expect(
      memoryEditor.getByRole("button", { name: "完成", exact: true }),
    ).toBeInViewport();
    await expect(
      memoryEditor.getByRole("button", { name: "下载记忆模板", exact: true }),
    ).toBeInViewport();
    await page.screenshot({ path: `${prefix}-memory.png` });
    await memoryEditor
      .getByRole("button", { name: "完成", exact: true })
      .click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".memory-details")).toContainText(editedMemory);
    await expect(
      dialog.getByRole("switch", { name: "每日自动记忆", exact: true }),
    ).toBeVisible();
    await dialog.locator(".persona-options > summary").click();
    await expect(dialog.locator("#persona-temperature")).toHaveValue("0.85");
    await expect(dialog.locator("#persona-tokens")).toHaveCount(0);
    await dialog.getByRole("button", { name: "保存伙伴", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await page
      .getByRole("button", { name: "编辑灵感草稿", exact: true })
      .click();
    await expect(dialog.locator(".personality-details")).toContainText(
      "修改后的性格正文",
    );
    await expect(dialog.locator(".memory-details")).toContainText(editedMemory);
    const saved = await page.evaluate(async () => {
      const dbPath = "/src/data/db/index.ts";
      const { db } = await import(/* @vite-ignore */ dbPath);
      const persona = await db.personas.get("layout-persona");
      return {
        name: persona?.name,
        systemPrompt: persona?.systemPrompt,
        memory: persona?.memory,
        temperature: persona?.temperature,
      };
    });
    expect(saved).toEqual({
      name: "灵感草稿",
      systemPrompt: editedPersonality,
      memory: editedMemory,
      temperature: 0.85,
    });
    expect(errors).toEqual([]);
  });
}
