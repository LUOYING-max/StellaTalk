import { mkdir, readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
  await mkdir(".cache", { recursive: true });
});

async function fits(page: Page) {
  expect(
    await page
      .locator(".data-page")
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}

async function openSection(
  page: Page,
  section: "appearance" | "backup" | "diagnostics",
) {
  await page.getByRole("button", { name: "返回设置", exact: true }).click();
  const selector = {
    appearance: ".appearance-panel",
    backup: ".data-disclosure",
    diagnostics: ".usage-disclosure",
  }[section];
  await page.locator(`${selector} > summary`).click();
  await expect(
    page.getByRole("button", { name: "返回设置", exact: true }),
  ).toBeVisible();
}

const homeEntries = [
  { selector: ".appearance-panel", section: "appearance", title: "外观" },
  { selector: ".chat-panel", section: "chat", title: "聊天" },
  { selector: ".data-disclosure", section: "backup", title: "数据与备份" },
  {
    selector: ".usage-disclosure",
    section: "diagnostics",
    title: "使用与诊断",
  },
  { selector: ".privacy-disclosure", section: "privacy", title: "隐私与安全" },
] as const;

for (const width of [320, 390, 1366]) {
  test(`设置首页保留独立卡片、个人资料概览与响应布局 ${width}`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width, height: width === 1366 ? 900 : 844 });
    await page.goto("/settings/data?section=appearance");
    for (const theme of ["樱花", "深色"]) {
      await page.getByRole("radio", { name: theme, exact: true }).check();
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        theme === "樱花" ? "sakura" : "dark",
      );
      await fits(page);
      await page.screenshot({
        path: `.cache/settings-cards-appearance-${theme}-${width}.png`,
        animations: "disabled",
      });
      await page.getByRole("button", { name: "返回设置", exact: true }).click();
      await expect(page).toHaveURL(/\/settings\/data$/);
      await expect(
        page.getByRole("heading", { name: "设置", exact: true }),
      ).toBeVisible();
      await expect(page.locator(".profile-eyebrow")).toHaveText("个人资料");
      await expect(
        page.getByLabel("工作区概览", { exact: true }),
      ).toContainText("伙伴");
      await expect(page.locator(".settings-subpage")).toHaveCount(0);
      await fits(page);
      await page.screenshot({
        path: `.cache/settings-home-${theme}-${width}.png`,
        animations: "disabled",
      });

      const cards = await page
        .locator(homeEntries.map((entry) => entry.selector).join(","))
        .evaluateAll((elements) =>
          elements.map((element) => {
            const bounds = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            const summary = element.querySelector("summary")!;
            const summaryBounds = summary.getBoundingClientRect();
            return {
              x: bounds.x,
              y: bounds.y,
              right: bounds.right,
              bottom: bounds.bottom,
              width: bounds.width,
              border: parseFloat(style.borderTopWidth),
              radius: parseFloat(style.borderTopLeftRadius),
              summaryHeight: summaryBounds.height,
              open: element.hasAttribute("open"),
              summaryFits: summary.scrollWidth <= summary.clientWidth,
            };
          }),
        );
      expect(cards).toHaveLength(5);
      for (const card of cards) {
        expect(card.border).toBeGreaterThanOrEqual(1);
        expect(card.radius).toBeGreaterThanOrEqual(12);
        expect(card.summaryHeight).toBeGreaterThanOrEqual(44);
        expect(card.summaryFits).toBe(true);
        expect(card.open).toBe(false);
      }
      const [appearance, chat, backup, diagnostics, privacy] = cards;
      if (width === 1366) {
        expect(Math.abs(appearance!.y - chat!.y)).toBeLessThan(2);
        expect(chat!.x - appearance!.right).toBeGreaterThanOrEqual(12);
      } else {
        expect(chat!.y - appearance!.bottom).toBeGreaterThanOrEqual(12);
      }
      const secondaryGap = width === 1366 ? 12 : 10;
      expect(diagnostics!.y - backup!.bottom).toBeGreaterThanOrEqual(
        secondaryGap,
      );
      expect(privacy!.y - diagnostics!.bottom).toBeGreaterThanOrEqual(
        secondaryGap,
      );
      await page.locator(".data-disclosure > summary").click();
      await expect(
        page.getByRole("button", { name: "导出脱敏备份", exact: true }),
      ).toBeVisible();
      await fits(page);
      await page.screenshot({
        path: `.cache/settings-cards-backup-${theme}-${width}.png`,
        animations: "disabled",
      });
      await page.getByRole("button", { name: "返回设置", exact: true }).click();
      await page.locator(".appearance-panel > summary").click();
      await expect(page).toHaveURL(/\?section=appearance$/);
    }
    expect(errors).toEqual([]);
  });
}

test("设置独立卡片进入子页，顶部返回保持父级层次", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/data");
  for (const entry of homeEntries) {
    await page.locator(`${entry.selector} > summary`).click();
    await expect(page).toHaveURL(new RegExp(`\\?section=${entry.section}$`));
    await expect(
      page.getByRole("heading", { name: entry.title, exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "返回设置", exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/data$/);
    await expect(
      page.getByRole("button", { name: "编辑个人资料", exact: true }),
    ).toBeVisible();
  }
  await page.goto("/settings/data?section=background");
  await expect(
    page.getByRole("heading", { name: "后台与通知", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "返回聊天设置", exact: true }).click();
  await expect(page).toHaveURL(/\?section=chat$/);
  await expect(
    page.getByRole("heading", { name: "聊天", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "返回设置", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/data$/);
});

test("外观和备份适配窄屏、桌面以及浅色、深色和樱花主题", async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/data?section=appearance", {
    waitUntil: "domcontentloaded",
  });
  const preview = page.getByLabel("当前外观预览");
  await expect(preview).toContainText("浅色");
  for (const theme of ["浅色", "深色", "樱花"]) {
    await page.getByRole("radio", { name: theme, exact: true }).check();
    await expect(preview).toContainText(theme);
    await fits(page);
    await page.screenshot({
      path: `.cache/settings-redesign-appearance-${theme}-390.png`,
      animations: "disabled",
    });
    await openSection(page, "backup");
    await expect(
      page.getByRole("button", { name: "导出脱敏备份", exact: true }),
    ).toBeVisible();
    await fits(page);
    await page.screenshot({
      path: `.cache/settings-redesign-backup-${theme}-390.png`,
      animations: "disabled",
    });
    await openSection(page, "appearance");
  }
  await page.getByRole("radio", { name: "宽松", exact: true }).check();
  for (const width of [320, 768, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    for (const section of ["appearance", "backup", "diagnostics"] as const) {
      await openSection(page, section);
      await fits(page);
      if (section === "diagnostics") {
        await expect(page.locator(".settings-subpage")).not.toContainText(
          /输入 Token|输出 Token|本地估算/,
        );
        await expect(
          page.getByRole("button", { name: "检查更新", exact: true }),
        ).toBeVisible();
      }
      await page.screenshot({
        path: `.cache/settings-redesign-${section}-${width}.png`,
        animations: "disabled",
      });
    }
  }
  expect(errors).toEqual([]);
});

test("备份可导出、取消恢复与确认恢复本机偏好", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/data?section=backup", {
    waitUntil: "domcontentloaded",
  });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出脱敏备份", exact: true }).click();
  const saved = await download;
  const path = testInfo.outputPath("settings-backup.json");
  await saved.saveAs(path);
  const text = await readFile(path, "utf8");
  const backup = JSON.parse(text);
  expect(backup.version).toBe(3);
  expect(backup.data.settings).toBeDefined();
  expect(text).not.toMatch(/ciphertext|kdfParams|security:device-key/);
  await page.getByLabel("选择备份文件", { exact: true }).setInputFiles(path);
  const confirm = page.getByRole("dialog", { name: "替换本地数据？" });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText("文件校验失败时原数据会保留");
  await confirm.getByRole("button", { name: "取消", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(
    page.getByRole("button", { name: "导出脱敏备份", exact: true }),
  ).toBeEnabled();
  backup.data.settings.layoutSize = "comfortable";
  await page.getByLabel("选择备份文件", { exact: true }).setInputFiles({
    name: "restore.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await expect(confirm).toBeVisible();
  await confirm
    .getByRole("button", { name: "导入并替换", exact: true })
    .click();
  await expect(confirm).toBeHidden();
  await expect(
    page.getByText("备份已恢复，请重新输入各连接的凭据。", { exact: true }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute(
    "data-layout-size",
    "comfortable",
  );
  await page.getByRole("button", { name: "返回设置", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "编辑个人资料", exact: true }),
  ).toBeVisible();
});
