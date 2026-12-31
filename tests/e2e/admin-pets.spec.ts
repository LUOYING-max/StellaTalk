import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { AdminPet } from "../../src/admin/types";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=";
test("管理员可上传预览发布宠物，刷新后下架并删除，320px无溢出", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 320, height: 740 });
  let item: AdminPet | undefined;
  let image = `data:image/png;base64,${png}`;
  let conflict = false;
  const revisions: number[] = [];
  await page.addInitScript(() =>
    sessionStorage.setItem(
      "stellatalk:admin:session:v1",
      JSON.stringify({
        accessToken: "pet-test",
        grantToken: "pet-grant",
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
    expect(request.headers().authorization).toBe("Bearer pet-test");
    expect(request.headers()["x-admin-grant"]).toBe("pet-grant");
    const respond = (data: unknown, status = 200) =>
      route.fulfill({ headers, status, json: { data } });
    if (path === "/admin/me")
      return respond({
        id: "pet-admin",
        username: "admin",
        displayName: "宠物管理员",
        role: "admin",
      });
    if (path === "/admin/media/packs")
      return respond({
        items: [
          {
            id: "character-dusk-star",
            name: "暮星",
            imageCount: 10,
            stickerCount: 10,
          },
        ],
      });
    if (path === "/admin/media")
      return respond({ items: [], total: 0, page: 0, size: 24 });
    if (path === "/admin/pets" && request.method() === "GET")
      return respond({
        items: item ? [item] : [],
        total: item ? 1 : 0,
        page: 0,
        size: 24,
      });
    if (path === "/admin/pets" && request.method() === "POST") {
      const input = request.postDataJSON();
      image = input.dataUrl;
      expect(image).toMatch(/^data:image\/(webp|png);base64,/);
      item = {
        id: "11111111-2222-4333-8444-555555555555",
        name: input.name,
        status: "draft",
        revision: 1,
        mimeType: "image/webp",
        byteSize: 68,
        width: 1,
        height: 1,
        sha256: "a".repeat(64),
        createdAt: "2026-11-19T00:00:00Z",
        updatedAt: "2026-11-19T00:00:00Z",
        imageUrl: null,
      };
      return respond(item, 201);
    }
    if (path.endsWith("/content")) return respond({ dataUrl: image });
    if (path.startsWith("/admin/pets/") && request.method() === "PUT") {
      const input = request.postDataJSON();
      expect(item?.status).toBe("published");
      expect(input.dataUrl).toBeUndefined();
      expect(input.revision).toBe(item!.revision);
      revisions.push(input.revision);
      item = { ...item!, name: input.name, revision: item!.revision + 1 };
      return respond(item);
    }
    if (path.endsWith("/publish")) {
      const input = request.postDataJSON();
      revisions.push(input.revision);
      if (conflict) {
        conflict = false;
        return route.fulfill({
          headers,
          status: 409,
          json: { error: { code: "MEDIA_CONFLICT", safeMessage: "版本冲突" } },
        });
      }
      item = { ...item!, status: "published", revision: item!.revision + 1 };
      return respond(item);
    }
    if (path.endsWith("/withdraw")) {
      revisions.push(request.postDataJSON().revision);
      item = { ...item!, status: "withdrawn", revision: item!.revision + 1 };
      return respond(item);
    }
    if (path.startsWith("/admin/pets/") && request.method() === "DELETE") {
      revisions.push(Number(url.searchParams.get("revision")));
      item = undefined;
      return route.fulfill({ headers, status: 204 });
    }
    return route.fulfill({
      status: 404,
      headers,
      json: { error: { code: "NOT_FOUND", safeMessage: "fixture" } },
    });
  });
  await page.goto("/admin.html#/media");
  await expect(
    page.getByRole("heading", { name: "素材管理", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "聊天宠物", exact: true }).click();
  await page.getByRole("button", { name: "添加宠物", exact: true }).click();
  await page.locator("#admin-pet-file").setInputFiles({
    name: "透明小猫.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  await page.getByLabel("宠物名称", { exact: true }).fill("自定义小猫");
  await expect(page.locator(".pet-preview img")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await mkdir("artifacts/admin-pets", { recursive: true });
  await page.screenshot({
    path: "artifacts/admin-pets/editor-320.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "保存宠物草稿", exact: true }).click();
  await expect(page.locator(".pet-card h3")).toHaveText("自定义小猫");
  conflict = true;
  await page.getByRole("button", { name: "发布宠物", exact: true }).click();
  await page.getByRole("button", { name: "确认发布宠物", exact: true }).click();
  await expect(
    page.getByText("宠物已被其他管理员修改，请关闭并刷新列表后重试。", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "确认发布宠物", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "关闭并刷新宠物", exact: true })
    .click();
  await page.getByRole("button", { name: "发布宠物", exact: true }).click();
  await page.getByRole("button", { name: "确认发布宠物", exact: true }).click();
  await expect(page.locator(".pet-card")).toContainText("已发布");
  await page.reload();
  await page.getByRole("button", { name: "聊天宠物", exact: true }).click();
  await expect(page.locator(".pet-card")).toContainText("已发布");
  await page.getByRole("button", { name: "修改名字", exact: true }).click();
  await expect(page.locator("#admin-pet-file")).toHaveCount(0);
  await page.getByLabel("宠物名称", { exact: true }).fill("猫咪的新名字");
  await page.getByRole("button", { name: "保存宠物名字", exact: true }).click();
  await expect(page.locator(".pet-card h3")).toHaveText("猫咪的新名字");
  await expect(page.locator(".pet-card")).toContainText("已发布");
  await page.getByRole("button", { name: "预览宠物", exact: true }).click();
  await expect(page.locator(".pet-preview img")).toBeVisible();
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await page.screenshot({
    path: "artifacts/admin-pets/published-320.png",
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "下架宠物", exact: true }).click();
  await page.getByRole("button", { name: "确认下架宠物", exact: true }).click();
  await expect(page.locator(".pet-card")).toContainText("已下架");
  await page.getByRole("button", { name: "删除宠物", exact: true }).click();
  await page.getByRole("button", { name: "确认删除宠物", exact: true }).click();
  await expect(page.locator(".pet-card")).toHaveCount(0);
  expect(revisions).toEqual([1, 1, 2, 3, 4]);
});
