import { test, expect, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test.setTimeout(90000);
test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
});

interface NotificationProbe {
  permission: NotificationPermission;
  requested: NotificationPermission;
  requests: number;
}

async function mockNotifications(
  page: Page,
  requested: NotificationPermission,
) {
  await page.addInitScript((result) => {
    const probe: NotificationProbe = {
      permission: "default",
      requested: result,
      requests: 0,
    };
    Object.assign(window, { __taskNotificationProbe: probe });
    class LocalNotification {
      static get permission() {
        return probe.permission;
      }
      static async requestPermission() {
        probe.requests++;
        probe.permission = probe.requested;
        return probe.permission;
      }
      close() {}
    }
    Object.defineProperty(window, "Notification", {
      configurable: true,
      value: LocalNotification,
    });
  }, requested);
}

async function readSchedules(page: Page) {
  return page.evaluate(async () => {
    const path = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ path);
    return await db.schedules.toArray();
  });
}

async function prepareTask(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/personas", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("伙伴的名字").fill("权限验收伙伴");
  await dialog.getByRole("button", { name: "编辑性格", exact: true }).click();
  await page
    .getByLabel("角色提示词", { exact: true })
    .fill("你负责本地任务权限验收。");
  await page.locator(".document-heading .btn.primary").click();
  await dialog.getByRole("button", { name: "保存伙伴", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => {
    history.pushState({}, "", "/tasks");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page.locator(".empty-tasks")).toBeVisible();
  await expect(page.locator('.tasks-page a[href="/proactive"]')).toHaveCount(0);
  await expect(page.locator(".empty-tasks a")).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "新建任务", exact: true }),
  ).toHaveCount(1);
  await page.getByRole("link", { name: "新建任务", exact: true }).click();
  await expect(page.locator(".topbar")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "新建任务", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".task-edit-page details")).toHaveCount(0);
  await expect(page.locator(".task-edit-page .back-link")).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "返回任务", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".page-actions > *")).toHaveCount(1);
  await expect(page.getByLabel("任务名称", { exact: true })).toBeVisible();
  await expect(page.getByLabel("时区", { exact: true })).toBeVisible();
  await page.getByLabel("任务名称").fill("通知权限验收任务");
  await page.locator("#target").selectOption({ label: "权限验收伙伴" });
  await page.getByLabel("任务提示词").fill("请给我一句本地验收提示。");
}

test("首次创建拒绝通知后不保存、不跳转；允许后创建并开启消息通知", async ({
  page,
}) => {
  await mockNotifications(page, "denied");
  await prepareTask(page);
  const requests = () =>
    page.evaluate(
      () =>
        (window as unknown as { __taskNotificationProbe: NotificationProbe })
          .__taskNotificationProbe.requests,
    );
  expect(await requests()).toBe(0);
  await page.getByRole("button", { name: "保存任务", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("未获通知权限");
  await expect(page).toHaveURL(new RegExp("/tasks/new/edit$"));
  expect(await readSchedules(page)).toHaveLength(0);
  expect(await requests()).toBe(1);
  await page.evaluate(() => {
    (
      window as unknown as { __taskNotificationProbe: NotificationProbe }
    ).__taskNotificationProbe.requested = "granted";
  });
  await page.getByRole("button", { name: "保存任务", exact: true }).click();
  await expect(page).toHaveURL(new RegExp("/tasks$"));
  const schedules = await readSchedules(page);
  expect(schedules).toHaveLength(1);
  expect(schedules[0]).toMatchObject({
    enabled: true,
    notificationEnabled: true,
  });
  expect(await requests()).toBe(2);
  await page.screenshot({
    path: ".cache/task-notification-authorized-mobile.png",
    fullPage: true,
  });
  await page
    .getByRole("link", { name: "编辑通知权限验收任务", exact: true })
    .click();
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.locator(".topbar")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "编辑任务", exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel("任务名称", { exact: true })).toBeVisible();
    await expect(page.getByLabel("时区", { exact: true })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `.cache/task-edit-always-visible-${width}.png`,
      fullPage: true,
    });
  }
  await page.goBack();
  await expect(page).toHaveURL(/\/tasks$/);
});

test("暂停后重新启用被拒绝仍保持暂停，允许后启用", async ({ page }) => {
  await mockNotifications(page, "granted");
  await prepareTask(page);
  await page.getByRole("button", { name: "保存任务", exact: true }).click();
  await expect(page).toHaveURL(new RegExp("/tasks$"));
  const card = page
    .locator(".task-card")
    .filter({ hasText: "通知权限验收任务" });
  const toggle = card.locator('.switch input[type="checkbox"]');
  await toggle.click();
  await expect(card).toContainText("已暂停");
  await page.evaluate(() => {
    const state = (
      window as unknown as { __taskNotificationProbe: NotificationProbe }
    ).__taskNotificationProbe;
    state.permission = "denied";
    state.requested = "denied";
  });
  await toggle.click();
  await expect(page.getByRole("alert")).toContainText("任务未启用");
  await expect(toggle).not.toBeChecked();
  await expect(card).toContainText("已暂停");
  expect((await readSchedules(page))[0]).toMatchObject({
    enabled: false,
    notificationEnabled: true,
  });
  await page.evaluate(() => {
    (
      window as unknown as { __taskNotificationProbe: NotificationProbe }
    ).__taskNotificationProbe.requested = "granted";
  });
  await toggle.click();
  await expect(card).toContainText("已启用");
  await expect(toggle).toBeChecked();
  expect((await readSchedules(page))[0]).toMatchObject({
    enabled: true,
    notificationEnabled: true,
  });
  await expect(
    page.getByRole("region", { name: "消息通知", exact: true }),
  ).toContainText("已允许");
  await expect(
    page.getByRole("button", { name: "发送测试消息", exact: true }),
  ).toHaveCount(0);
});
