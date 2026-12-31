import { mkdir, readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

const screenshots = ".cache/background-video-posters";
type PosterWindow = Window & {
  releasePosterDecoders?: () => void;
  pendingPosterDecoders?: number;
};

async function setup(page: Page, blocked = false, delayPoster = false) {
  await mockWorkspaceAccount(page);
  await page.addInitScript(
    ({ blocked, delayPoster }) => {
      const target = window as PosterWindow;
      if (blocked)
        HTMLMediaElement.prototype.play = function () {
          return Promise.reject(
            new DOMException("Autoplay denied", "NotAllowedError"),
          );
        };
      if (delayPoster) {
        let delay = true;
        const pending: (() => void)[] = [];
        const original = Object.getOwnPropertyDescriptor(
          HTMLMediaElement.prototype,
          "src",
        )!;
        Object.defineProperty(HTMLMediaElement.prototype, "src", {
          ...original,
          set(value: string) {
            if (
              delay &&
              this instanceof HTMLVideoElement &&
              this.preload === "auto" &&
              !this.isConnected
            ) {
              pending.push(() => original.set!.call(this, value));
              target.pendingPosterDecoders = pending.length;
            } else original.set!.call(this, value);
          },
        });
        target.releasePosterDecoders = () => {
          delay = false;
          for (const release of pending.splice(0)) release();
        };
      }
    },
    { blocked, delayPoster },
  );
  await mkdir(screenshots, { recursive: true });
  await page.goto("/chats", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".profile-entry h1").first()).toHaveText("我", {
    timeout: 30_000,
  });
}

async function setCover(page: Page, source: string) {
  await page.evaluate(async (source) => {
    const path = "/src/stores/workspace.ts";
    const { useWorkspaceStore } = await import(/* @vite-ignore */ path);
    await useWorkspaceStore().setSettings({
      userCover: source,
      theme: "light",
      activeCustomThemeId: "",
    });
  }, source);
}

async function openProfile(page: Page) {
  await page.locator(".mobile-chat-header .profile-entry").click();
  await expect(page.locator(".profile-drawer")).toBeVisible();
}

async function firstFrame(page: Page) {
  const poster = page.locator(".profile-cover .background-video-poster");
  await expect(poster).toBeVisible();
  await expect(poster).toHaveAttribute("src", /^data:image\/jpeg;base64,/);
  await expect
    .poll(() =>
      poster.evaluate(
        (element: HTMLImageElement) =>
          element.complete && element.naturalWidth > 0,
      ),
    )
    .toBe(true);
  const player = page.locator(".profile-cover video");
  await expect(player).toHaveCSS("opacity", "0");
  expect(
    await player.evaluate((element: HTMLVideoElement) => element.controls),
  ).toBe(false);
  const size = await page.locator(".profile-cover-image").boundingBox();
  expect(size!.width).toBe(page.viewportSize()!.width);
  expect(size!.height).toBeGreaterThan(120);
  const imageSize = await poster.boundingBox();
  expect(imageSize!.x).toBeCloseTo(size!.x, 0);
  expect(imageSize!.y).toBeCloseTo(size!.y, 0);
  expect(imageSize!.width).toBeCloseTo(size!.width, 0);
  expect(imageSize!.height).toBeCloseTo(size!.height, 0);
  return poster;
}

for (const width of [390, 320]) {
  test(`个人视频封面 ${width}px：未解码和自动播放被拒绝时不露出原生播放器`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 568 });
    await setup(page, true, true);
    const source = `data:video/mp4;base64,${(await readFile("tests/fixtures/api-tutorial.mp4")).toString("base64")}`;
    await setCover(page, source);
    await openProfile(page);
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as PosterWindow).pendingPosterDecoders ?? 0,
        ),
      )
      .toBeGreaterThan(0);
    const player = page.locator(".profile-cover video");
    await expect(player).toHaveCSS("opacity", "0");
    await expect(
      page.locator(".profile-cover .background-video-poster"),
    ).toHaveCount(0);
    await page.screenshot({ path: `${screenshots}/loading-${width}.png` });
    await page.evaluate(() =>
      (window as PosterWindow).releasePosterDecoders!(),
    );
    const poster = await firstFrame(page);
    const initialPoster = await poster.getAttribute("src");
    await page.screenshot({ path: `${screenshots}/blocked-${width}.png` });
    await page.keyboard.press("Escape");
    await expect(page.locator(".profile-drawer")).toHaveCount(0);
    await openProfile(page);
    await firstFrame(page);
    await expect(page.locator(".background-video-poster")).toHaveAttribute(
      "src",
      initialPoster!,
    );
    const next = `data:video/webm;base64,${(await readFile("tests/fixtures/background-loop.webm")).toString("base64")}`;
    await setCover(page, next);
    await expect(player).toHaveCSS("opacity", "0");
    await expect(player).toHaveAttribute("src", next);
    await firstFrame(page);
    await expect(page.locator(".background-video-poster")).not.toHaveAttribute(
      "src",
      initialPoster!,
    );
    await page.screenshot({ path: `${screenshots}/switched-${width}.png` });
    expect(
      await page
        .locator(".profile-drawer")
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
  });
}

test("背景实际画面提交后播放，隐藏再恢复仍无原生加载占位", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  const source = `data:video/mp4;base64,${(await readFile("tests/fixtures/api-tutorial.mp4")).toString("base64")}`;
  await setCover(page, source);
  await openProfile(page);
  const player = page.locator(".profile-cover video");
  await expect(player).toHaveCSS("opacity", "1");
  expect(
    await player.evaluate(
      (element: HTMLVideoElement) =>
        !element.paused &&
        element.muted &&
        element.loop &&
        element.playsInline &&
        !element.controls,
    ),
  ).toBe(true);
  await expect(
    page.locator(".profile-cover .background-video-poster"),
  ).toHaveCount(0);
  await expect(player).toHaveAttribute("poster", /^data:image\/jpeg;base64,/);
  await page.screenshot({ path: `${screenshots}/playing-390.png` });
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await firstFrame(page);
  expect(
    await player.evaluate((element: HTMLVideoElement) => element.paused),
  ).toBe(true);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => false,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(player).toHaveCSS("opacity", "1");
  await expect(
    page.locator(".profile-cover .background-video-poster"),
  ).toHaveCount(0);
});
