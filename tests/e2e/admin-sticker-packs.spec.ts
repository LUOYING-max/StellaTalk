import { mkdir } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type {
  AdminStickerPackDetail,
  AdminStickerUpload,
} from "../../src/admin/sticker-packs-types";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
async function expectFit(page: Page, target: Locator) {
  const width = page.viewportSize()!.width;
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
  const box = await target.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
  expect(
    await target.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
}

for (const width of [320, 1280]) {
  test(`${width}px 后台表情包：多图部分失败重试、确认发布、下架和整包删除`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: width === 320 ? 780 : 900 });
    let detail: AdminStickerPackDetail | undefined;
    const uploads = new Map<string, { id: string; data: string }>();
    const attempts: AdminStickerUpload[] = [];
    let rejectSecond = true;
    await page.addInitScript(() =>
      sessionStorage.setItem(
        "stellatalk:admin:session:v1",
        JSON.stringify({
          accessToken: "sticker-test",
          grantToken: "sticker-grant",
          expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
          ownsAuthSession: true,
        }),
      ),
    );
    await page.route("**/api/v1/**", async (route) => {
      const request = route.request(),
        url = new URL(request.url()),
        path = url.pathname.replace(/^\/api\/v1/, "");
      const headers = {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "*",
      };
      if (request.method() === "OPTIONS")
        return route.fulfill({ status: 204, headers });
      expect(request.headers().authorization).toBe("Bearer sticker-test");
      expect(request.headers()["x-admin-grant"]).toBe("sticker-grant");
      const respond = (data: unknown, status = 200) =>
        route.fulfill({ headers, status, json: { data } });
      if (path === "/admin/me")
        return respond({
          id: "sticker-admin",
          username: "admin",
          displayName: "管理员",
          role: "admin",
        });
      if (path === "/admin/media/packs") return respond({ items: [] });
      if (path === "/admin/media")
        return respond({ items: [], total: 0, page: 0, size: 24 });
      if (path === "/admin/sticker-packs" && request.method() === "GET")
        return respond({
          items: detail ? [detail.pack] : [],
          total: detail ? 1 : 0,
          page: 0,
          size: 24,
        });
      if (path === "/admin/sticker-packs" && request.method() === "POST") {
        const input = request.postDataJSON();
        detail = {
          pack: {
            id: "11111111-2222-4333-8444-555555555555",
            name: input.name,
            description: input.description,
            status: "draft",
            revision: 1,
            itemCount: 0,
            byteSize: 0,
            coverUrl: null,
            createdAt: "2026-11-19T00:00:00Z",
            updatedAt: "2026-11-19T00:00:00Z",
          },
          items: [],
        };
        return respond(detail, 201);
      }
      if (path.endsWith("/items") && request.method() === "POST") {
        const input = request.postDataJSON() as AdminStickerUpload;
        attempts.push(input);
        if (input.name === "第二张" && rejectSecond) {
          rejectSecond = false;
          return route.fulfill({
            headers,
            status: 503,
            json: {
              error: {
                code: "SERVICE_UNAVAILABLE",
                safeMessage: "测试中的单张失败，可重试",
              },
            },
          });
        }
        expect(input.revision).toBe(detail!.pack.revision);
        expect(input.dataUrl).toMatch(/^data:image\/(png|webp);base64,/);
        if (!uploads.has(input.clientId)) {
          const id = `22222222-3333-4444-8555-${String(detail!.items.length + 1).padStart(12, "0")}`;
          uploads.set(input.clientId, { id, data: input.dataUrl });
          detail!.pack.revision++;
          detail!.pack.itemCount++;
          detail!.pack.byteSize += 68;
          detail!.items.push({
            id,
            name: input.name,
            tags: input.tags,
            mimeType: "image/webp",
            byteSize: 68,
            width: 1,
            height: 1,
            sha256: "a".repeat(64),
            url: null,
          });
        }
        return respond(detail);
      }
      if (path.endsWith("/publish")) {
        expect(request.postDataJSON().revision).toBe(detail!.pack.revision);
        detail!.pack.status = "published";
        detail!.pack.revision++;
        return respond(detail);
      }
      if (path.endsWith("/withdraw")) {
        expect(request.postDataJSON().revision).toBe(detail!.pack.revision);
        detail!.pack.status = "withdrawn";
        detail!.pack.revision++;
        return respond(detail);
      }
      if (path.endsWith("/content")) {
        const id = path.split("/").at(-2);
        return respond({
          dataUrl: [...uploads.values()].find((item) => item.id === id)!.data,
        });
      }
      if (
        path.startsWith("/admin/sticker-packs/") &&
        request.method() === "DELETE"
      ) {
        expect(Number(url.searchParams.get("revision"))).toBe(
          detail!.pack.revision,
        );
        detail = undefined;
        return route.fulfill({ headers, status: 204 });
      }
      if (path.startsWith("/admin/sticker-packs/")) return respond(detail);
      return route.fulfill({
        headers,
        status: 404,
        json: { error: { code: "NOT_FOUND", safeMessage: "fixture" } },
      });
    });
    await page.goto("/admin.html#/media");
    await page.getByRole("button", { name: "表情包", exact: true }).click();
    await expect(page.locator(".sticker-pack-manager")).toHaveAttribute(
      "open",
      "",
    );
    await page.getByRole("button", { name: "创建表情包", exact: true }).click();
    let editor = page.getByRole("dialog", { name: "创建表情包", exact: true });
    await editor
      .getByLabel("包名称", { exact: true })
      .fill("带中文长名称的整包表情验收");
    await editor
      .getByLabel("包说明", { exact: true })
      .fill("同一个包内逐张压缩，失败项重试后统一发布。");
    await editor
      .getByRole("button", { name: "创建草稿并添加图片", exact: true })
      .click();
    editor = page.getByRole("dialog", { name: "管理表情包", exact: true });
    await editor.getByLabel("选择多张表情图片", { exact: true }).setInputFiles([
      {
        name: "第一张.png",
        mimeType: "image/png",
        buffer: Buffer.from(png, "base64"),
      },
      {
        name: "第二张.png",
        mimeType: "image/png",
        buffer: Buffer.from(png, "base64"),
      },
    ]);
    await editor
      .getByRole("button", { name: "继续上传 / 重试失败项", exact: true })
      .click();
    await expect(
      editor.getByRole("heading", { name: "本次上传 1 / 2", exact: true }),
    ).toBeVisible();
    await expect(editor.getByRole("alert")).toContainText("单张失败");
    await expect(
      editor.getByRole("button", { name: "发布整个表情包", exact: true }),
    ).toBeDisabled();
    await expectFit(page, editor);
    await mkdir("artifacts/admin-sticker-packs", { recursive: true });
    await page.screenshot({
      path: `artifacts/admin-sticker-packs/${width}-partial.png`,
      fullPage: true,
    });
    await editor
      .getByRole("button", { name: "继续上传 / 重试失败项", exact: true })
      .click();
    await expect(
      editor.getByRole("heading", { name: "本次上传 2 / 2", exact: true }),
    ).toBeVisible();
    expect(attempts).toHaveLength(3);
    expect(attempts[1]!.clientId).toBe(attempts[2]!.clientId);
    await editor
      .getByRole("button", { name: "发布整个表情包", exact: true })
      .click();
    const confirmation = page.getByRole("dialog", {
      name: "确认发布表情包",
      exact: true,
    });
    await expect(confirmation).toContainText("2张");
    await expectFit(page, confirmation);
    await page.screenshot({
      path: `artifacts/admin-sticker-packs/${width}-publish.png`,
      fullPage: true,
    });
    await confirmation
      .getByRole("button", { name: "确认发布表情包", exact: true })
      .click();
    await expect(
      editor.getByLabel("选择多张表情图片", { exact: true }),
    ).toHaveCount(0);
    await editor
      .getByRole("button", { name: "预览图片", exact: true })
      .first()
      .click();
    await expect(
      editor
        .getByRole("region", { name: "包内已保存表情", exact: true })
        .locator("img"),
    ).toHaveCount(1);
    await editor
      .getByRole("button", { name: "下架整个表情包", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "确认下架表情包", exact: true })
      .getByRole("button", { name: "确认下架表情包", exact: true })
      .click();
    await editor.getByRole("button", { name: "关闭", exact: true }).click();
    await page.reload();
    await page.getByRole("button", { name: "表情包", exact: true }).click();
    await expect(page.locator(".sticker-pack-manager")).toHaveAttribute(
      "open",
      "",
    );
    await expect(page.locator(".sticker-pack-card")).toContainText("已下架");
    await page.getByRole("button", { name: "删除表情包", exact: true }).click();
    await page
      .getByRole("dialog", { name: "确认删除表情包", exact: true })
      .getByRole("button", { name: "确认删除表情包", exact: true })
      .click();
    await expect(page.locator(".sticker-pack-card")).toHaveCount(0);
    expect(detail).toBeUndefined();
  });
}
