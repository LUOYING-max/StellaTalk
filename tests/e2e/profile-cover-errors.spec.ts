import { mkdir } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

const screenshotDirectory = ".cache/profile-cover-errors";
const oversizedCover = {
  name: "too-large-cover.png",
  mimeType: "image/png",
  buffer: Buffer.alloc(10 * 1024 * 1024 + 1),
};

test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
  await mkdir(screenshotDirectory, { recursive: true });
});

async function openProfile(page: Page) {
  await page.locator(".mobile-chat-header .profile-entry").click();
  const profile = page.locator(".profile-drawer");
  await expect(profile).toBeVisible();
  return profile;
}

async function prepareProfile(page: Page) {
  await page.goto("/chats", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".profile-entry h1").first()).toHaveText("我", {
    timeout: 30_000,
  });
  const initialCover = await page.evaluate(async () => {
    const storePath = "/src/stores/workspace.ts";
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#487d83";
    context.fillRect(0, 0, 640, 360);
    context.fillStyle = "#d7e9dc";
    context.beginPath();
    context.arc(490, 95, 50, 0, Math.PI * 2);
    context.fill();
    const source = canvas.toDataURL("image/png");
    await useWorkspaceStore().setSettings({
      theme: "light",
      activeCustomThemeId: "",
      userCover: source,
    });
    return source;
  });
  const profile = await openProfile(page);
  await expect(profile.locator(".profile-cover img")).toHaveAttribute(
    "src",
    initialCover,
  );
  return { profile, initialCover };
}

async function expectFloatingError(
  page: Page,
  profile: Locator,
  width: number,
) {
  const toast = page.locator(".profile-cover-error.app-toast.error");
  await expect(toast).toBeVisible();
  await expect(toast).toContainText("不能超过 10 MB");
  await expect(toast).toHaveAttribute("role", "alert");
  await expect(toast).toHaveCSS("position", "fixed");
  await expect(profile).toBeVisible();
  await expect(page.locator("#app .app-toast")).toHaveCount(0);
  const geometry = await toast.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const backdrop = document.querySelector(".profile-backdrop");
    const hit = document.elementFromPoint(
      bounds.left + bounds.width / 2,
      bounds.top + bounds.height / 2,
    );
    return {
      left: bounds.left,
      right: bounds.right,
      top: bounds.top,
      bottom: bounds.bottom,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      bodySibling:
        element.parentElement === document.body &&
        backdrop?.parentElement === document.body,
      aboveDrawer: hit === element || !!hit?.closest(".profile-cover-error"),
      background: getComputedStyle(element).backgroundColor,
    };
  });
  expect(geometry.bodySibling).toBe(true);
  expect(geometry.aboveDrawer).toBe(true);
  expect(geometry.left).toBeGreaterThanOrEqual(8);
  expect(geometry.right).toBeLessThanOrEqual(width - 8);
  expect(geometry.top).toBeGreaterThanOrEqual(0);
  expect(geometry.bottom).toBeLessThanOrEqual(page.viewportSize()!.height);
  expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);
  const rgb = geometry.background.match(/\d+(?:\.\d+)?/g)!.map(Number);
  expect(rgb[0]).toBeGreaterThan(rgb[1]!);
  expect(rgb[0]).toBeGreaterThan(rgb[2]!);
  return toast;
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 320, height: 568 },
]) {
  test.describe(`个人封面上传失败 ${viewport.width}px`, () => {
    test.use({ viewport });

    test("红色浮动提示位于面板上方，关闭不残留，重试可保存", async ({
      page,
    }) => {
      test.setTimeout(60_000);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const { profile, initialCover } = await prepareProfile(page);
      const input = profile.getByLabel("个人封面文件", { exact: true });
      await input.setInputFiles(oversizedCover);
      await expectFloatingError(page, profile, viewport.width);
      await expect(profile.locator(".profile-cover img")).toHaveAttribute(
        "src",
        initialCover,
      );
      await expect(page).toHaveURL(/\/chats$/);
      await page.screenshot({
        path: `${screenshotDirectory}/error-${viewport.width}.png`,
      });

      await page.keyboard.press("Escape");
      await expect(profile).toHaveCount(0);
      await expect(page.locator(".app-toast")).toHaveCount(0);
      await expect(page.locator(".mobile-chat-header")).toBeVisible();
      await openProfile(page);
      await expect(page.locator(".app-toast")).toHaveCount(0);
      await expect(profile.locator(".profile-cover img")).toHaveAttribute(
        "src",
        initialCover,
      );

      await input.setInputFiles(oversizedCover);
      await expectFloatingError(page, profile, viewport.width);
      const replacement = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 360;
        const context = canvas.getContext("2d")!;
        context.fillStyle = "#d2b1b7";
        context.fillRect(0, 0, 640, 360);
        return canvas.toDataURL("image/png").split(",")[1]!;
      });
      await input.setInputFiles({
        name: "valid-retry-cover.png",
        mimeType: "image/png",
        buffer: Buffer.from(replacement, "base64"),
      });
      await expect(page.locator(".app-toast")).toHaveCount(0);
      const cover = profile.locator(".profile-cover img");
      await expect(cover).not.toHaveAttribute("src", initialCover);
      await expect(cover).toHaveAttribute("src", /^data:image\//);
      await expect
        .poll(() =>
          cover.evaluate(
            (element: HTMLImageElement) =>
              element.complete && element.naturalWidth > 0,
          ),
        )
        .toBe(true);
      const savedCover = await cover.getAttribute("src");
      await page.keyboard.press("Escape");
      await openProfile(page);
      await expect(profile.locator(".profile-cover img")).toHaveAttribute(
        "src",
        savedCover!,
      );
      await expect(page.locator(".app-toast")).toHaveCount(0);
      await page.screenshot({
        path: `${screenshotDirectory}/retry-${viewport.width}.png`,
      });
      expect(errors).toEqual([]);
    });
  });
}

test("个人封面红色提示自动消失，面板和原封面保持", async ({ page }) => {
  test.setTimeout(45_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const { profile, initialCover } = await prepareProfile(page);
  await profile
    .getByLabel("个人封面文件", { exact: true })
    .setInputFiles(oversizedCover);
  const toast = await expectFloatingError(page, profile, 390);
  await expect(toast).toHaveCount(0, { timeout: 7_000 });
  await expect(profile).toBeVisible();
  await expect(profile.locator(".profile-cover img")).toHaveAttribute(
    "src",
    initialCover,
  );
  await expect(page.locator("#app .app-toast")).toHaveCount(0);
});
