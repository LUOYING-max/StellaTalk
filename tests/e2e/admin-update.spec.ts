import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("实际管理端资产在登录前提醒更新，校验失败可重试并显示安装状态", async ({
  page,
}) => {
  const preview = process.env.ADMIN_STANDALONE_PREVIEW_URL;
  test.skip(!preview, "需要实际管理端 APK 提取资产的预览地址");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const state = window as unknown as {
      androidBridge: object;
      Capacitor: object;
      adminUpdateCalls: Array<{
        method: string;
        options: Record<string, unknown>;
      }>;
      adminUpdaterEvents: Record<string, (event: unknown) => void>;
    };
    state.androidBridge = {};
    state.adminUpdateCalls = [];
    state.adminUpdaterEvents = {};
    state.Capacitor = {
      PluginHeaders: [
        {
          name: "AdminSessionStore",
          methods: ["read", "write", "clear"].map((name) => ({
            name,
            rtype: "promise",
          })),
        },
        {
          name: "AppUpdater",
          methods: [
            ...[
              "getStatus",
              "startUpdate",
              "cancelUpdate",
              "openInstallPermissionSettings",
              "removeListener",
            ].map((name) => ({ name, rtype: "promise" })),
            { name: "addListener", rtype: "callback" },
          ],
        },
      ],
      nativePromise(
        plugin: string,
        method: string,
        options: Record<string, unknown>,
      ) {
        if (plugin === "AdminSessionStore") return Promise.resolve({});
        state.adminUpdateCalls.push({ method, options });
        if (method === "getStatus")
          return Promise.resolve({
            supported: true,
            canInstall: true,
            versionName: "1.0.5",
            versionCode: 6,
          });
        return Promise.resolve(
          method === "startUpdate" ? { state: "downloading" } : {},
        );
      },
      nativeCallback(
        _plugin: string,
        _method: string,
        options: { eventName: string },
        callback: (event: unknown) => void,
      ) {
        state.adminUpdaterEvents[options.eventName] = callback;
        return Promise.resolve(options.eventName);
      },
    };
  });
  await page.route("**/download/admin/latest.json", (route) =>
    route.fulfill({
      headers: {
        "access-control-allow-origin": "*",
        "cache-control": "no-store",
      },
      json: {
        schemaVersion: 1,
        packageName: "com.stellatalk.admin",
        version: "1.0.6",
        versionCode: 7,
        sha256: "a".repeat(64),
        size: 4_000_000,
        downloadUrl: "https://example.test/admin.apk",
        releaseNotes: "改进公告管理与更新提醒",
        publishedAt: "2026-11-15T01:00:00Z",
      },
    }),
  );
  await page.goto(preview!);
  const dialog = page.getByRole("dialog", { name: "管理端有新版本" });
  await expect(dialog).toBeVisible();
  const bounds = await dialog.boundingBox();
  expect(Math.abs(bounds!.x + bounds!.width / 2 - 195)).toBeLessThan(2);
  expect(Math.abs(bounds!.y + bounds!.height / 2 - 422)).toBeLessThan(3);
  await mkdir("artifacts/admin-update", { recursive: true });
  await page.screenshot({
    path: "artifacts/admin-update/mobile-update-prompt.png",
    fullPage: true,
  });
  await dialog.getByRole("button", { name: "立即更新" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              adminUpdateCalls: Array<{ method: string; options: unknown }>;
            }
          ).adminUpdateCalls.find((call) => call.method === "startUpdate")
            ?.options,
      ),
    )
    .toMatchObject({
      packageName: "com.stellatalk.admin",
      versionCode: 7,
      sha256: "a".repeat(64),
    });
  await page.evaluate(() =>
    (
      window as unknown as {
        adminUpdaterEvents: Record<string, (event: unknown) => void>;
      }
    ).adminUpdaterEvents.failed({ message: "安装包 SHA-256 校验失败" }),
  );
  await expect(dialog).toContainText("安装包 SHA-256 校验失败");
  await dialog.getByRole("button", { name: "重新下载" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as { adminUpdateCalls: Array<{ method: string }> }
          ).adminUpdateCalls.filter((call) => call.method === "startUpdate")
            .length,
      ),
    )
    .toBe(2);
  await page.evaluate(() =>
    (
      window as unknown as {
        adminUpdaterEvents: Record<string, (event: unknown) => void>;
      }
    ).adminUpdaterEvents.completed({ percent: 100 }),
  );
  await expect(dialog).toContainText("安装包校验通过");
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.reload();
  await expect(dialog).toBeVisible();
});
