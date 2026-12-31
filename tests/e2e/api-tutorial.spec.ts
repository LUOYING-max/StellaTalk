import { readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";
import type { ApiTutorial } from "../../src/core/app/tutorial";

const video = readFileSync("tests/fixtures/api-tutorial.mp4");
const videoUrl = "/tutorial-videos/550e8400-e29b-41d4-a716-446655440000.mp4";
const published: ApiTutorial = {
  providerId: "deepseek",
  revision: 3,
  title: "AI 连接配置教程",
  description: "创建 API Key、填写地址并选择模型。",
  enabled: true,
  videoUrl,
  mimeType: "video/mp4",
  byteSize: video.length,
  updatedAt: "2026-11-17T12:00:00Z",
};
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};
for (const width of [320, 1366]) {
  test(`AI 连接教程可播放、关闭和跳转密钥控制台（${width}px）`, async ({
    page,
  }) => {
    await mockWorkspaceAccount(page);
    await page.setViewportSize({ width, height: 844 });
    await page.route(
      "**/api/v1/tutorials/api-configuration/providers",
      (route) => route.fulfill({ headers: cors, json: { data: [published] } }),
    );
    await page.route("**/tutorial-videos/**", (route) =>
      route.fulfill({ headers: cors, contentType: "video/mp4", body: video }),
    );
    await page.goto("/settings/connections");
    const card = page.locator('[data-provider-id="deepseek"]');
    await expect(
      page
        .locator('[data-provider-id="doubao"]')
        .getByRole("button", { name: "观看教程" }),
    ).toHaveCount(0);
    await card.getByRole("button", { name: "观看教程", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: published.title });
    await expect(dialog).toBeVisible();
    const player = dialog.locator("video");
    await expect
      .poll(() =>
        player.evaluate((element: HTMLVideoElement) => element.duration),
      )
      .toBeGreaterThan(0);
    await player.evaluate(async (element: HTMLVideoElement) => {
      element.muted = true;
      await element.play();
    });
    await expect
      .poll(() =>
        player.evaluate((element: HTMLVideoElement) => element.currentTime),
      )
      .toBeGreaterThan(0.1);
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
    await expect(dialog.getByText("横屏观看", { exact: true })).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: "切换到横屏" }),
    ).toHaveCount(0);
    const frame = dialog.locator(".api-tutorial-frame");
    if (width === 320) {
      // Exercise Android WebViews that reject native fullscreen/orientation.
      await frame.evaluate((element) => {
        for (const name of ["requestFullscreen", "webkitRequestFullscreen"])
          Object.defineProperty(element, name, {
            configurable: true,
            value: undefined,
          });
      });
    }
    const position = await player.evaluate((element: HTMLVideoElement) => {
      element.pause();
      return element.currentTime;
    });
    await mkdir(".cache/tutorial-preview", { recursive: true });
    await page.screenshot({
      path: `.cache/tutorial-preview/inline-${width}.png`,
    });
    await dialog.getByRole("button", { name: "全屏观看" }).click();
    await expect(frame).toHaveClass(/is-fullscreen/);
    await expect(frame).not.toHaveClass(/is-landscape/);
    if (width === 1366)
      await expect
        .poll(() =>
          frame.evaluate((element) => document.fullscreenElement === element),
        )
        .toBe(true);
    await expect(
      frame.getByRole("button", { name: "切换到横屏" }),
    ).toBeVisible();
    await page.screenshot({
      path: `.cache/tutorial-preview/fullscreen-${width}.png`,
    });
    await frame.getByRole("button", { name: "切换到横屏" }).click();
    await expect(frame).toHaveClass(/is-landscape/);
    const portraitButton = frame.getByRole("button", { name: "切换到竖屏" });
    await expect(portraitButton).toBeVisible();
    const bounds = await portraitButton.boundingBox();
    const viewport = page.viewportSize()!;
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.y).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height);
    if (width === 320)
      expect(
        await frame
          .locator(".api-tutorial-screen")
          .evaluate((element) => element.clientWidth),
      ).toBe(viewport.height);
    await expect
      .poll(() =>
        player.evaluate((element: HTMLVideoElement) => element.currentTime),
      )
      .toBe(position);
    await page.screenshot({
      path: `.cache/tutorial-preview/landscape-${width}.png`,
    });
    await portraitButton.click();
    await expect(frame).not.toHaveClass(/is-landscape/);
    await frame.getByRole("button", { name: "退出全屏" }).click();
    await expect(frame).not.toHaveClass(/is-fullscreen/);
    await expect(
      dialog.getByRole("button", { name: "切换到横屏" }),
    ).toHaveCount(0);
    if (width === 1366) {
      await dialog.getByRole("button", { name: "全屏观看" }).click();
      await expect
        .poll(() =>
          frame.evaluate((element) => document.fullscreenElement === element),
        )
        .toBe(true);
      await page.evaluate(() => document.exitFullscreen());
      await expect(frame).not.toHaveClass(/is-fullscreen/);
    }
    await dialog.getByRole("button", { name: "关闭弹窗" }).click();
    await expect(page.locator("video")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.screenshot({
      path: `.cache/tutorial-preview/providers-${width}.png`,
      fullPage: true,
    });
    await page.getByRole("button", { name: "添加连接", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "添加 AI 连接" });
    await editor.locator("#connection-service").selectOption("deepseek");
    await expect(
      editor.getByRole("link", { name: "创建 API Key" }),
    ).toBeVisible();
    await expect(
      editor.getByRole("link", { name: "创建 API Key" }),
    ).toHaveAttribute("href", "https://platform.deepseek.com/api_keys");
    await mkdir(".cache/tutorial-preview", { recursive: true });
    await page.screenshot({
      path: `.cache/tutorial-preview/connections-${width}.png`,
      fullPage: true,
    });
  });
}
test("后台管理员上传视频、预览并控制用户端展示", async ({ page }) => {
  const state = {
    ...published,
    revision: 1,
    enabled: false,
    videoUrl: null as string | null,
    byteSize: 0,
    mimeType: null as string | null,
  };
  let uploads = 0,
    saves = 0,
    deletes = 0;
  const doubao = { ...state, providerId: "doubao", title: "豆包配置教程" };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() =>
    sessionStorage.setItem(
      "stellatalk:admin:session:v1",
      JSON.stringify({
        accessToken: "tutorial-test-admin-token",
        grantToken: "tutorial-test-admin-grant",
        ownsAuthSession: true,
        expiresAt: new Date(Date.now() + 1800000).toISOString(),
      }),
    ),
  );
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    let data: unknown;
    if (path.endsWith("/admin/me"))
      data = {
        id: "admin",
        username: "admin",
        displayName: "管理员",
        role: "admin",
      };
    else if (
      path.endsWith(
        "/admin/tutorials/api-configuration/providers/deepseek/video",
      ) &&
      request.method() === "DELETE"
    ) {
      expect(new URL(request.url()).searchParams.get("revision")).toBe(
        String(state.revision),
      );
      deletes++;
      Object.assign(state, {
        revision: state.revision + 1,
        enabled: false,
        videoUrl: null,
        mimeType: null,
        byteSize: 0,
      });
      data = state;
    } else if (
      path.endsWith(
        "/admin/tutorials/api-configuration/providers/deepseek/video",
      )
    ) {
      expect(request.headers()["x-admin-grant"]).toBe(
        "tutorial-test-admin-grant",
      );
      expect(request.headers()["content-type"]).toBe("video/mp4");
      expect(request.postDataBuffer()).toEqual(video);
      expect(new URL(request.url()).searchParams.get("revision")).toBe("1");
      uploads++;
      Object.assign(state, {
        revision: 2,
        videoUrl,
        mimeType: "video/mp4",
        byteSize: video.length,
      });
      data = state;
    } else if (
      path.endsWith("/admin/tutorials/api-configuration/providers/deepseek")
    ) {
      if (request.method() === "PUT") {
        const input = request.postDataJSON();
        expect(input.revision).toBe(state.revision);
        saves++;
        Object.assign(state, input, { revision: state.revision + 1 });
      }
      data = state;
    } else if (
      path.endsWith("/admin/tutorials/api-configuration/providers/doubao")
    ) {
      data = doubao;
    } else {
      await route.fulfill({ status: 404, headers: cors, json: {} });
      return;
    }
    await route.fulfill({ headers: cors, json: { data } });
  });
  await page.route("**/tutorial-videos/**", (route) =>
    route.fulfill({ headers: cors, contentType: "video/mp4", body: video }),
  );
  await page.goto("/admin.html#/tutorials");
  await expect(
    page.getByRole("heading", { name: "教程视频", exact: true }),
  ).toBeVisible();
  await page.getByLabel("教程分类", { exact: true }).selectOption("deepseek");
  const toggle = page.getByRole("checkbox", {
    name: "显示观看教程入口",
  });
  await expect(toggle).toBeDisabled();
  await page.getByLabel("教程标题").fill("从零配置 API");
  await page
    .locator('input[type="file"]')
    .setInputFiles("tests/fixtures/api-tutorial.mp4");
  await expect(page.getByLabel("教程视频预览")).toHaveAttribute(
    "src",
    /^blob:/,
  );
  await page.getByRole("button", { name: "上传视频", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("视频上传成功");
  await expect(toggle).toBeEnabled();
  await toggle.check();
  await page.getByRole("button", { name: "保存设置", exact: true }).click();
  await expect(page.getByRole("status")).toContainText(
    "DeepSeek卡片已显示教程",
  );
  expect(uploads).toBe(1);
  expect(saves).toBe(1);
  expect(state.title).toBe("从零配置 API");
  expect(state.enabled).toBe(true);
  await page.reload();
  await page.getByLabel("教程分类", { exact: true }).selectOption("deepseek");
  await expect(page.getByLabel("教程视频预览")).toHaveAttribute(
    "src",
    new RegExp(videoUrl),
  );
  await mkdir(".cache/tutorial-preview", { recursive: true });
  await page.screenshot({
    path: ".cache/tutorial-preview/admin.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "删除视频", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "删除教程视频？" });
  await expect(confirm).toBeVisible();
  expect(deletes).toBe(0);
  await confirm.getByRole("button", { name: "确认删除", exact: true }).click();
  await expect(confirm).toHaveCount(0);
  expect(deletes).toBe(1);
  expect(state.videoUrl).toBeNull();
  await expect(toggle).toBeDisabled();
  await page.getByLabel("教程分类", { exact: true }).selectOption("doubao");
  await expect(page.getByLabel("教程标题", { exact: true })).toHaveValue(
    "豆包配置教程",
  );
  expect(doubao.revision).toBe(1);
});
