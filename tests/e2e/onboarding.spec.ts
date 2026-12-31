import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

const receiptKey = "stellatalk:onboarding:v1:workspace-ui-test";
const version = "2026-11-14.3";
const steps = [
  "从个人主页出发",
  "连接你的 AI",
  "创建你的伙伴",
  "开始第一段聊天",
  "把空间变成你的样子",
];
const destinations = [
  "/chats",
  "/settings/connections",
  "/settings/personas",
  "/chats",
  "/settings/data",
];

test("设置中联系官方卡片默认可见并可打开反馈", async ({ page }, testInfo) => {
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/settings/data");
  const contact = page.getByRole("button", { name: "联系官方", exact: true });
  await expect(contact).toBeVisible();
  await expect(page.getByText("管理员微信", { exact: true })).toHaveCount(0);
  const bounds = await contact.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320);
  await page.screenshot({
    path: testInfo.outputPath("settings-feedback-card.png"),
    fullPage: true,
  });
  await expect(contact).not.toContainText("反馈与回复");
  await expect(contact.locator("button")).toHaveCount(0);
  await contact.click();
  await expect(page).toHaveURL(/\/chats\/official-feedback$/);
});

async function receipt(page: Page) {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, receiptKey);
}

async function expectGuideFits(page: Page) {
  const dialog = page.locator(".onboarding-dialog");
  await expect(dialog).toBeVisible();
  const bounds = await dialog.boundingBox();
  const viewport = page.viewportSize()!;
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height + 1);
  expect(bounds!.width).toBeLessThanOrEqual(300);
  expect(bounds!.height).toBeLessThanOrEqual(190);
  const ring = await page.locator(".onboarding-spotlight").boundingBox();
  if (ring) {
    const overlapWidth =
      Math.min(bounds!.x + bounds!.width, ring.x + ring.width) -
      Math.max(bounds!.x, ring.x);
    const overlapHeight =
      Math.min(bounds!.y + bounds!.height, ring.y + ring.height) -
      Math.max(bounds!.y, ring.y);
    expect(
      overlapWidth <= 0 || overlapHeight <= 0,
      "引导卡片不应遮住高亮操作区域",
    ).toBe(true);
  }
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(viewport.width + 1);
  await expect(
    page
      .getByRole("dialog", { name: "新手引导", exact: true })
      .getByRole("button", { name: "跳过引导", exact: true }),
  ).toBeInViewport();
}

for (const viewport of [
  { width: 390, height: 844, theme: "light" },
  { width: 320, height: 568, theme: "light" },
  { width: 1366, height: 900, theme: "light" },
  { width: 390, height: 844, theme: "dark" },
]) {
  test(`${viewport.width}px ${viewport.theme} 真实页面逐步引导、实际表单交互及完成后不重复`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(120000);
    page.setDefaultTimeout(15000);
    page.setDefaultNavigationTimeout(30000);
    await mockWorkspaceAccount(page, { onboarding: true });
    await page.setViewportSize(viewport);
    await page.goto("/chats");
    const guide = page.getByRole("dialog", { name: "新手引导", exact: true });
    await expect(guide).toBeVisible();
    if (viewport.theme === "dark")
      await page.evaluate(async () => {
        const storePath = "/src/stores/workspace.ts";
        const { useWorkspaceStore } = await import(
          /* @vite-ignore */ storePath
        );
        await useWorkspaceStore().setSettings({ theme: "dark" });
      });
    await expect(page.locator("html")).toHaveAttribute(
      "data-theme",
      viewport.theme,
    );
    await expect(page.locator(".profile-drawer")).toBeVisible();
    await expect(
      page.locator('[data-onboarding="profile-settings"]'),
    ).toBeInViewport();
    await expect(
      guide.getByRole("heading", { name: steps[0], exact: true }),
    ).toBeVisible();
    await expect(guide.getByLabel("引导进度", { exact: true })).toHaveText(
      "1 / 5",
    );
    await expect(
      guide.getByRole("button", { name: "上一步", exact: true }),
    ).toBeDisabled();
    expect(await receipt(page)).toBeNull();
    await expectGuideFits(page);
    await expect
      .poll(() =>
        page
          .locator(".onboarding-shade")
          .first()
          .evaluate((element) => getComputedStyle(element).backdropFilter),
      )
      .toContain("blur(");
    await page.screenshot({
      path: testInfo.outputPath("onboarding-first.png"),
    });

    await guide.getByRole("button", { name: "下一步", exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/connections$/, {
      timeout: 20000,
    });
    await expect(page.locator(".connections-page")).toBeVisible();
    await expect(
      guide.getByRole("heading", { name: steps[1], exact: true }),
    ).toBeVisible();
    await expectGuideFits(page);
    await guide.getByRole("button", { name: "上一步", exact: true }).click();
    await expect(page).toHaveURL(/\/chats$/);
    await expect(page.locator(".profile-drawer")).toBeVisible();
    await expect(
      guide.getByRole("heading", { name: steps[0], exact: true }),
    ).toBeVisible();

    for (let index = 1; index < steps.length; index++) {
      await guide.getByRole("button", { name: "下一步", exact: true }).click();
      await expect(
        guide.getByRole("heading", { name: steps[index], exact: true }),
      ).toBeVisible();
      await expect(guide.getByLabel("引导进度", { exact: true })).toHaveText(
        `${index + 1} / 5`,
      );
      await expect(page).toHaveURL(
        index === steps.length - 1
          ? /\/settings\/data(?:\?section=appearance)?$/
          : new RegExp(`${destinations[index]}$`),
        { timeout: 20000 },
      );
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        viewport.theme,
      );
      await expect(page.locator(".onboarding-spotlight")).toBeVisible();
      await expectGuideFits(page);
      await page.screenshot({
        path: testInfo.outputPath(`onboarding-step-${index + 1}.png`),
      });
      if (index === 1 || index === 2 || index === 3) {
        const target =
          index === 1
            ? "connection-create"
            : index === 2
              ? "persona-create"
              : "new-chat";
        await page
          .locator(`[data-onboarding="${target}"]:visible`)
          .first()
          .click();
        const editor = page.locator(
          `[role="dialog"]:has([data-onboarding-editor="${index === 1 ? "connections" : index === 2 ? "personas" : "chat"}"])`,
        );
        await expect(editor).toBeVisible();
        await expect(guide).toBeVisible();
        await expect(
          guide.getByRole("button", { name: "下一步", exact: true }),
        ).toHaveCount(0);
        if (index === 1 || index === 2) {
          const input = editor
            .locator(
              index === 2
                ? "#persona-name"
                : 'input[type="text"], input:not([type])',
            )
            .first();
          await input.fill("引导中的真实输入");
          await expect(input).toHaveValue("引导中的真实输入");
          await expect(input).toBeFocused();
        }
        await expectGuideFits(page);
        await page.screenshot({
          path: testInfo.outputPath(`onboarding-editor-${index + 1}.png`),
        });
        if (
          index === 2 &&
          viewport.width === 390 &&
          viewport.theme === "light"
        ) {
          await editor
            .getByRole("button", { name: "编辑性格", exact: true })
            .click();
          const documentEditor = page.locator(".persona-document-page");
          await expect(documentEditor).toBeVisible();
          const textarea = documentEditor.getByRole("textbox", {
            name: "角色提示词",
            exact: true,
          });
          await textarea.fill("引导中保留的未保存性格");
          await expect(textarea).toBeFocused();
          await expectGuideFits(page);
          await documentEditor
            .getByRole("button", { name: "选择基础性格", exact: true })
            .click();
          const presetDialog = page.getByRole("dialog", {
            name: "基础性格",
            exact: true,
          });
          await presetDialog
            .getByRole("radio", { name: "空白", exact: true })
            .check();
          await presetDialog
            .getByRole("button", { name: "应用空白", exact: true })
            .click();
          const confirmation = page.locator(".el-message-box");
          await expect(confirmation).toBeVisible();
          await confirmation
            .getByRole("button", { name: "保留性格", exact: true })
            .click();
          await expect(confirmation).toBeHidden();
          await expect(textarea).toHaveValue("引导中保留的未保存性格");
          await expect(guide).toBeVisible();
          await expect(
            guide.getByLabel("引导进度", { exact: true }),
          ).toHaveText("3 / 5");
          await documentEditor
            .getByRole("button", { name: "取消", exact: true })
            .click();
          await expect(editor).toBeVisible();
        }
        await editor
          .getByRole("button", { name: "关闭弹窗", exact: true })
          .click();
        await expect(editor).toHaveCount(0);
        await expect(
          guide.getByRole("button", { name: "下一步", exact: true }),
        ).toBeEnabled();
      }
    }
    await expect(
      page.locator('[data-onboarding="appearance-settings"]'),
    ).toBeVisible();
    await page
      .locator('[data-onboarding="appearance-settings"] input[value="dark"]')
      .check();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(
      guide.getByRole("button", { name: "开始使用", exact: true }),
    ).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath("onboarding-last.png") });
    await guide.getByRole("button", { name: "开始使用", exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/data(?:\?section=appearance)?$/);
    await expect(guide).toHaveCount(0);
    await expect
      .poll(() => receipt(page))
      .toMatchObject({
        accountId: "workspace-ui-test",
        version,
        status: "completed",
      });
    expect(Number.isNaN(Date.parse((await receipt(page)).finishedAt))).toBe(
      false,
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator(".app-shell")).toBeVisible();
    await expect(guide).toHaveCount(0);
  });
}

test("一次性引导链接重新打开已看过的引导，关闭后刷新不会重复", async ({
  page,
}) => {
  await mockWorkspaceAccount(page);
  await page.goto("/chats?onboarding=1");
  const guide = page.getByRole("dialog", { name: "新手引导", exact: true });
  await expect(guide).toBeVisible();
  await expect(
    guide.getByRole("heading", { name: steps[0], exact: true }),
  ).toBeVisible();
  await expect(page).not.toHaveURL(/onboarding=1/);
  await guide.getByRole("button", { name: "跳过引导", exact: true }).click();
  await expect(guide).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".app-shell")).toBeVisible();
  await expect(guide).toHaveCount(0);
});

test("设置中重新查看引导，Escape 和跳过都保存选择且刷新不自动重开", async ({
  page,
}) => {
  await mockWorkspaceAccount(page, { onboarding: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/chats");
  const guide = page.getByRole("dialog", { name: "新手引导", exact: true });
  await expect(guide).toBeVisible();
  await guide.getByRole("button", { name: "跳过引导", exact: true }).click();
  await expect(guide).toHaveCount(0);
  await expect.poll(() => receipt(page)).toMatchObject({ status: "skipped" });
  await page.goto("/settings/data");
  await expect(
    page.getByRole("heading", { name: "设置", exact: true }),
  ).toBeVisible();
  await expect(guide).toHaveCount(0);
  await page.locator(".usage-disclosure > summary").click();
  await page
    .getByRole("button", { name: "重新查看新手引导", exact: true })
    .click();
  await expect(guide).toBeVisible();
  await expect(
    guide.getByRole("heading", { name: steps[0], exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(guide).toHaveCount(0);
  await expect.poll(() => receipt(page)).toMatchObject({ status: "skipped" });

  await page.goto("/settings/data");
  await expect(guide).toHaveCount(0);
  await page.locator(".usage-disclosure > summary").click();
  await page
    .getByRole("button", { name: "重新查看新手引导", exact: true })
    .click();
  await expect(guide).toBeVisible();
  await guide.getByRole("button", { name: "跳过引导", exact: true }).click();
  await expect(guide).toHaveCount(0);
  await expect.poll(() => receipt(page)).toMatchObject({ status: "skipped" });
  await page.reload();
  await expect(page.locator(".app-shell")).toBeVisible();
  await expect(guide).toHaveCount(0);
});

for (const status of ["completed", "skipped"] as const) {
  test(`本次更新让上版已 ${status} 的老账号重新看到引导`, async ({ page }) => {
    await mockWorkspaceAccount(page, { onboarding: true });
    await page.addInitScript(
      ({ key, status }) => {
        if (localStorage.getItem(key)) return;
        localStorage.setItem(
          key,
          JSON.stringify({
            accountId: "workspace-ui-test",
            version: "2026-11-14.1",
            status,
            finishedAt: new Date().toISOString(),
          }),
        );
      },
      { key: receiptKey, status },
    );
    await page.goto("/chats");
    const guide = page.getByRole("dialog", { name: "新手引导", exact: true });
    await expect(guide).toBeVisible();
    await guide.getByRole("button", { name: "跳过引导", exact: true }).click();
    await expect(guide).toHaveCount(0);
    await expect
      .poll(() => receipt(page))
      .toMatchObject({ version, status: "skipped" });
    await page.reload();
    await expect(page.locator(".app-shell")).toBeVisible();
    await expect(guide).toHaveCount(0);
  });
}

test("登录与公开条款页不自动显示新手引导", async ({ page }) => {
  await page.goto("/login");
  await expect(
    page.getByRole("heading", { name: "樱绊永远都在", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".onboarding-guide")).toHaveCount(0);
  await page.goto("/legal/terms?from=login");
  await expect(
    page.getByRole("heading", { name: "用户协议", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".onboarding-guide")).toHaveCount(0);
});

test("协议确认完成前不显示引导，同意进入工作区后才自动显示", async ({
  page,
}) => {
  await mockWorkspaceAccount(page, { legalConsent: false, onboarding: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/chats");
  await expect(page).toHaveURL(/\/legal\/consent$/);
  await expect(
    page.getByRole("heading", { name: "使用前，请阅读协议", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".onboarding-guide")).toHaveCount(0);
  expect(await receipt(page)).toBeNull();
  await page
    .getByRole("checkbox", {
      name: "我已阅读并同意用户协议和隐私政策",
      exact: true,
    })
    .check();
  await page.getByRole("button", { name: "同意并继续", exact: true }).click();
  await expect(page).toHaveURL(/\/chats$/);
  await expect(
    page.getByRole("dialog", { name: "新手引导", exact: true }),
  ).toBeVisible();
});
