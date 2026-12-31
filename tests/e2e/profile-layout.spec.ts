import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
});

const sizes = ["compact", "standard", "comfortable"] as const;
const viewports = [
  { width: 390, height: 844, name: "phone" },
  { width: 320, height: 568, name: "narrow" },
  { width: 844, height: 390, name: "landscape" },
  { width: 1366, height: 900, name: "desktop" },
];
const signatures = [
  "慢慢生活，认真聊天。",
  "认真记录生活里的每一点美好，也期待每一次新的相遇。\n"
    .repeat(6)
    .slice(0, 120),
];

async function openProfile(
  page: Page,
  layoutSize: (typeof sizes)[number],
  userSignature: string,
  userCover = "",
) {
  await page.evaluate(async () => {
    const path = "/src/stores/workspace.ts";
    const { useWorkspaceStore } = await import(/* @vite-ignore */ path);
    const app = document.querySelector("#app") as HTMLElement & {
      __vue_app__: { config: { globalProperties: { $pinia: unknown } } };
    };
    const store = useWorkspaceStore(
      app.__vue_app__.config.globalProperties.$pinia,
    );
    if (!store.ready) {
      await new Promise<void>((resolve) => {
        const stop = store.$subscribe(() => {
          if (store.ready) {
            stop();
            resolve();
          }
        });
      });
    }
  });
  await page.evaluate(
    async (preferences) => {
      const path = "/src/stores/workspace.ts";
      const { useWorkspaceStore } = await import(/* @vite-ignore */ path);
      const app = document.querySelector("#app") as HTMLElement & {
        __vue_app__: { config: { globalProperties: { $pinia: unknown } } };
      };
      await useWorkspaceStore(
        app.__vue_app__.config.globalProperties.$pinia,
      ).setSettings(preferences);
    },
    { layoutSize, userSignature, userCover },
  );
  await expect(page.locator("html")).toHaveAttribute(
    "data-layout-size",
    layoutSize,
  );
  await page.evaluate(() =>
    window.dispatchEvent(new Event("stellatalk:profile")),
  );
  const profile = page.locator(".profile-drawer");
  await expect(profile).toBeVisible();
  await expect(
    profile.getByRole("button", { name: "退出登录", exact: true }),
  ).toHaveCount(0);
  await expect(profile.locator(".profile-signature")).toHaveText(userSignature);
  return profile;
}

test("个人主页在手机、窄屏、横屏和桌面保持分区间距且设置始终可达", async ({
  page,
}) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
    console.error("profile page error:", error.message);
  });
  await page.setViewportSize(viewports[0]!);
  await page.goto("/chats", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".profile-entry h1")).toBeVisible({
    timeout: 45000,
  });

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    for (const size of sizes) {
      for (const signature of signatures) {
        const profile = await openProfile(page, size, signature);
        await expect(profile.locator(".profile-themes")).not.toHaveAttribute(
          "open",
          "",
        );
        await expect(profile.locator(".profile-theme-options")).toBeHidden();
        expect(
          await profile
            .locator(".profile-content")
            .evaluate((content) =>
              content.lastElementChild?.classList.contains("profile-footer"),
            ),
        ).toBe(true);
        const measurements = await profile.evaluate((element) => {
          const rect = (selector: string) => {
            const bounds = element
              .querySelector(selector)!
              .getBoundingClientRect();
            return {
              top: bounds.top,
              bottom: bounds.bottom,
              left: bounds.left,
              right: bounds.right,
            };
          };
          return {
            width: element.clientWidth,
            scrollWidth: element.scrollWidth,
            height: element.clientHeight,
            contentDistribution: getComputedStyle(
              element.querySelector(".profile-content")!,
            ).justifyContent,
            menuItems: [...element.querySelectorAll(".profile-links a")].map(
              (item) => {
                const bounds = item.getBoundingClientRect();
                return {
                  top: bounds.top,
                  bottom: bounds.bottom,
                  left: bounds.left,
                  right: bounds.right,
                };
              },
            ),
            identity: rect(".profile-identity"),
            avatar: rect(".profile-avatar-link"),
            stats: rect(".profile-statistics"),
            links: rect(".profile-links"),
            management: rect(".profile-management"),
            themes: rect(".profile-themes"),
            footer: rect(".profile-footer"),
            camera: rect(".cover-action"),
          };
        });
        const context = `${viewport.name}/${size}/${signature.length}`;
        expect(measurements.contentDistribution, context).not.toBe(
          "space-between",
        );
        expect(measurements.scrollWidth, context).toBeLessThanOrEqual(
          measurements.width,
        );
        expect(
          measurements.camera.right <= measurements.avatar.left ||
            measurements.camera.left >= measurements.avatar.right ||
            measurements.camera.bottom <= measurements.avatar.top ||
            measurements.camera.top >= measurements.avatar.bottom,
          context,
        ).toBe(true);
        expect(measurements.avatar.bottom, context).toBeLessThanOrEqual(
          measurements.identity.bottom,
        );
        expect(measurements.identity.bottom, context).toBeLessThan(
          measurements.links.top,
        );
        expect(measurements.links.bottom, context).toBeLessThan(
          measurements.themes.top,
        );
        expect(measurements.management.bottom, context).toBeLessThan(
          measurements.footer.top,
        );
        expect(measurements.themes.bottom, context).toBeLessThan(
          measurements.footer.top,
        );
        expect(measurements.menuItems, context).toHaveLength(6);
        for (let index = 1; index < measurements.menuItems.length; index++) {
          expect(
            measurements.menuItems[index]!.top,
            context,
          ).toBeGreaterThanOrEqual(measurements.menuItems[index - 1]!.bottom);
          expect(measurements.menuItems[index]!.left, context).toBe(
            measurements.menuItems[0]!.left,
          );
          expect(measurements.menuItems[index]!.right, context).toBe(
            measurements.menuItems[0]!.right,
          );
        }
        expect(
          measurements.links.top - measurements.stats.bottom,
          context,
        ).toBeLessThanOrEqual(40);
        expect(
          measurements.themes.top - measurements.management.bottom,
          context,
        ).toBeLessThanOrEqual(40);
        expect(
          measurements.footer.top - measurements.themes.bottom,
          context,
        ).toBeLessThanOrEqual(40);
        for (const bounds of [
          measurements.identity,
          measurements.avatar,
          measurements.links,
          measurements.stats,
          measurements.management,
          measurements.themes,
          measurements.footer,
        ]) {
          expect(bounds.left, context).toBeGreaterThanOrEqual(0);
          expect(bounds.right, context).toBeLessThanOrEqual(measurements.width);
        }
        await expect(
          profile.getByRole("button", { name: "更换个人封面", exact: true }),
        ).toBeVisible();
        await expect(
          profile.getByRole("button", { name: "恢复默认封面", exact: true }),
        ).toHaveCount(0);
        await expect(profile.locator(".cover-action")).toHaveCount(1);

        if (size === "standard" && signature === signatures[0]) {
          await page.screenshot({
            path: `.cache/profile-layout-${viewport.name}.png`,
            animations: "disabled",
          });
        }
        const settings = profile.locator(".profile-footer a");
        await settings.scrollIntoViewIfNeeded();
        await expect(settings).toBeInViewport({ ratio: 0.99 });
        if (size === "standard" && signature === signatures[0]) {
          await page.screenshot({
            path: `.cache/profile-settings-bottom-${viewport.name}.png`,
            animations: "disabled",
          });
        }
        if (
          viewport.name === "narrow" &&
          size === "comfortable" &&
          signature === signatures[1]
        ) {
          await page.screenshot({
            path: ".cache/profile-layout-narrow-long-signature.png",
            animations: "disabled",
          });
        }
        await page.keyboard.press("Escape");
        await expect(profile).toBeHidden();
      }
    }
  }
  expect(errors).toEqual([]);
});

test("旧个人主页直达统一抽屉，资料编辑返回只关闭内层且保留联系人页参数", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/profile", { waitUntil: "domcontentloaded" });
  const profile = page.locator(".profile-drawer");
  await expect(profile).toBeVisible();
  await expect(page).toHaveURL(/\/chats$/);
  const edit = profile.getByRole("button", {
    name: "修改个人资料",
    exact: true,
  });
  await edit.click();
  const editor = page.getByRole("dialog", {
    name: "编辑个人资料",
    exact: true,
  });
  await expect(editor).toBeVisible();
  await expect(profile.locator(".profile-edit")).toHaveCount(0);
  const avatarBounds = await editor
    .locator(".my-avatar-button .user-avatar")
    .boundingBox();
  expect(avatarBounds!.width).toBeGreaterThanOrEqual(60);
  expect(avatarBounds!.height).toBeGreaterThanOrEqual(60);
  const badgeBounds = await editor.locator(".my-avatar-badge").boundingBox();
  expect(badgeBounds!.width).toBeLessThanOrEqual(28);
  await expect(page.locator(".profile-backdrop")).toHaveAttribute("inert", "");
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await expect(profile).toBeVisible();
  await expect(edit).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(profile).toBeHidden();
  await page.goto("/chats?profile=1&panel=contacts", {
    waitUntil: "domcontentloaded",
  });
  await expect(profile).toBeVisible();
  await expect(page).toHaveURL(/\/chats\?panel=contacts$/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".contacts-area")).toBeVisible();
});

test("自定义封面保留更换入口且刷新后没有重置按钮", async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/chats", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".profile-entry h1")).toBeVisible({
    timeout: 45000,
  });
  const profile = await openProfile(page, "standard", signatures[0]!);
  const choosing = page.waitForEvent("filechooser");
  await profile
    .getByRole("button", { name: "更换个人封面", exact: true })
    .click();
  const chooser = await choosing;
  expect(chooser.isMultiple()).toBe(false);
  const picture = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 540;
    const context = canvas.getContext("2d")!;
    const sky = context.createLinearGradient(0, 0, 0, 540);
    sky.addColorStop(0, "#8fbcce");
    sky.addColorStop(0.7, "#e7cda8");
    sky.addColorStop(1, "#c19b85");
    context.fillStyle = sky;
    context.fillRect(0, 0, 960, 540);
    context.fillStyle = "#fff0c9";
    context.beginPath();
    context.arc(730, 140, 48, 0, Math.PI * 2);
    context.fill();
    for (let ridge = 0; ridge < 3; ridge++) {
      context.fillStyle = ["#8ea29e", "#647c77", "#3f5c54"][ridge]!;
      context.beginPath();
      context.moveTo(0, 540);
      for (let x = 0; x <= 960; x += 8) {
        const y =
          300 +
          ridge * 75 +
          Math.sin(x / 110 + ridge) * 42 +
          Math.cos(x / 53) * 10;
        context.lineTo(x, y);
      }
      context.lineTo(960, 540);
      context.fill();
    }
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  await chooser.setFiles({
    // Android galleries may label real PNG bytes as a JPEG.
    name: "profile-landscape.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(picture, "base64"),
  });
  const cover = profile.locator(".profile-cover-image");
  await expect(cover).toBeVisible();
  await expect
    .poll(() =>
      cover.evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(900);
  const source = await cover.getAttribute("src");
  expect(source).toMatch(/^data:image\/(webp|png);base64,/);
  await profile.locator(".profile-themes > summary").click();
  for (const [label, theme] of [
    ["浅色", "light"],
    ["深色", "dark"],
    ["星空", "starry"],
    ["樱花", "sakura"],
  ]) {
    await profile
      .getByRole("button", { name: `切换${label}主题`, exact: true })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme!);
    await expect(cover).toHaveAttribute("src", source!);
    await page.screenshot({
      path: `.cache/profile-redesign-cover-${theme}.png`,
      animations: "disabled",
    });
  }
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".profile-entry h1")).toBeVisible();
  await page.evaluate(() =>
    window.dispatchEvent(new Event("stellatalk:profile")),
  );
  await expect(profile).toBeVisible();
  await expect(profile.locator(".profile-cover-image")).toHaveAttribute(
    "src",
    source!,
  );
  await expect(profile.locator(".cover-action")).toHaveCount(1);
  await expect(
    profile.getByRole("button", { name: "恢复默认封面", exact: true }),
  ).toHaveCount(0);
});
