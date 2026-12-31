import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type {
  AdminBuiltinMedia,
  AdminBuiltinMediaInput,
} from "../../src/admin/types";

test("管理员在320px下编辑、隐藏及恢复内置图片，冲突时保留草稿", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 320, height: 780 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  let item: AdminBuiltinMedia = {
    id: "image-01",
    packId: "character-dusk-star",
    kind: "image",
    name: "午后散步",
    category: "日常",
    tags: ["开心 微笑", "午后"],
    hidden: false,
    revision: 0,
    url: "/media-packs/character-dusk-star/images/image-01.png",
    width: 1,
    height: 1,
    byteSize: 68,
  };
  const packs = [
    { id: item.packId, name: "暮星", imageCount: 10, stickerCount: 8 },
  ];
  const mutations: string[] = [];
  let conflictNext = false;
  let listRequests = 0;
  await page.addInitScript(() =>
    sessionStorage.setItem(
      "stellatalk:admin:session:v1",
      JSON.stringify({
        accessToken: "builtin-test-access",
        grantToken: "builtin-test-grant",
        expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        ownsAuthSession: true,
      }),
    ),
  );
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/u, "");
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (request.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    expect(request.headers().authorization).toBe("Bearer builtin-test-access");
    expect(request.headers()["x-admin-grant"]).toBe("builtin-test-grant");
    const respond = (data: unknown) =>
      route.fulfill({ headers, json: { data } });
    if (path === "/admin/me")
      return respond({
        id: "builtin-admin",
        username: "operator",
        displayName: "素材管理员",
        role: "admin",
      });
    if (path === "/admin/media/packs") return respond({ items: packs });
    if (path === "/admin/media" || path === "/admin/pets")
      return respond({ items: [], total: 0, page: 0, size: 24 });
    if (path === "/admin/media/builtins") {
      listRequests++;
      return respond({ items: [item], total: 1, page: 0, size: 24 });
    }
    const itemPath = "/admin/media/builtins/" + item.packId + "/" + item.id;
    if (path === itemPath + "/content") return respond({ dataUrl: png });
    if (path === itemPath && request.method() === "PUT") {
      const input = request.postDataJSON() as AdminBuiltinMediaInput;
      expect(input.revision).toBe(item.revision);
      if (conflictNext) {
        conflictNext = false;
        item = { ...item, revision: item.revision + 1 };
        return route.fulfill({
          headers,
          status: 409,
          json: {
            error: { code: "MEDIA_CONFLICT", safeMessage: "素材已更新" },
          },
        });
      }
      expect(input.tags).toEqual(["开心 微笑", "午后"]);
      mutations.push("update");
      item = { ...item, ...input, revision: item.revision + 1 };
      return respond(item);
    }
    if (path === itemPath && request.method() === "DELETE") {
      expect(url.searchParams.get("revision")).toBe(String(item.revision));
      mutations.push("delete");
      item = { ...item, hidden: true, revision: item.revision + 1 };
      return route.fulfill({ status: 204, headers });
    }
    if (path === itemPath + "/restore") {
      expect(request.postDataJSON().revision).toBe(item.revision);
      mutations.push("restore");
      item = {
        ...item,
        name: "午后散步",
        hidden: false,
        revision: item.revision + 1,
      };
      return respond(item);
    }
    return route.fulfill({
      status: 404,
      headers,
      json: { error: { code: "NOT_FOUND", safeMessage: "未找到测试路由" } },
    });
  });
  await page.goto("/admin.html#/media", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", { name: "素材管理", exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  expect(listRequests).toBe(0);
  await page.getByRole("button", { name: "内置素材", exact: true }).click();
  const directory = page.locator(".admin-media-builtins");
  await directory.locator(":scope > summary").click();
  await expect(directory.locator(".builtin-item")).toContainText("午后散步");
  await directory
    .getByRole("button", { name: "编辑内置素材", exact: true })
    .click();
  let editor = page.getByRole("dialog", { name: "编辑内置素材", exact: true });
  await expect(editor.locator(".builtin-preview")).toBeVisible();
  await editor.getByLabel("名称", { exact: true }).fill("夜晚散步");
  await mkdir("artifacts/admin-builtin-media", { recursive: true });
  await page.screenshot({
    path: "artifacts/admin-builtin-media/editor-320.png",
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await editor
    .getByRole("button", { name: "保存内置素材", exact: true })
    .click();
  await expect(editor).toHaveCount(0);
  await expect(directory.locator(".builtin-item")).toContainText("夜晚散步");
  conflictNext = true;
  await directory
    .getByRole("button", { name: "编辑内置素材", exact: true })
    .click();
  editor = page.getByRole("dialog", { name: "编辑内置素材", exact: true });
  await editor.getByLabel("名称", { exact: true }).fill("未提交的名称");
  await editor
    .getByRole("button", { name: "保存内置素材", exact: true })
    .click();
  await expect(editor.getByRole("alert")).toContainText("其他管理员修改");
  await expect(editor.getByLabel("名称", { exact: true })).toHaveValue(
    "未提交的名称",
  );
  await expect(
    editor.getByRole("button", { name: "保存内置素材", exact: true }),
  ).toBeDisabled();
  await editor.getByRole("button", { name: "取消", exact: true }).click();
  await directory
    .getByRole("button", { name: "刷新内置素材", exact: true })
    .click();
  await expect(directory.locator(".builtin-item")).toContainText("版本 2");
  await directory
    .getByRole("button", { name: "删除内置素材", exact: true })
    .click();
  const deletion = page.getByRole("dialog", {
    name: "删除内置素材",
    exact: true,
  });
  await expect(deletion).toContainText("已有聊天中的图片仍然保留");
  await deletion.getByRole("button", { name: "确认删除", exact: true }).click();
  await expect(directory.locator(".builtin-item")).toContainText("已隐藏");
  await directory
    .getByRole("button", { name: "恢复原始素材", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "恢复原始素材", exact: true })
    .getByRole("button", { name: "确认恢复", exact: true })
    .click();
  await expect(directory.locator(".builtin-item")).toContainText("午后散步");
  await expect(directory.locator(".builtin-status")).toContainText("可用");
  await page.screenshot({
    path: "artifacts/admin-builtin-media/restored-320.png",
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect(mutations).toEqual(["update", "delete", "restore"]);
  expect(errors).toEqual([]);
});
