import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import type { AdminPet } from "../../src/admin/types";

for (const width of [320, 390]) {
  test(`${width}px 内置宠物可改名，上传图集重新进入后保留八帧预览`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 820 });
    await page.addInitScript(() =>
      sessionStorage.setItem(
        "stellatalk:admin:session:v1",
        JSON.stringify({
          accessToken: "atlas-test",
          grantToken: "atlas-grant",
          expiresAt: new Date(Date.now() + 1800000).toISOString(),
          ownsAuthSession: true,
        }),
      ),
    );
    const pets: AdminPet[] = [
      {
        id: "character-dusk-star",
        name: "暮星",
        source: "builtin",
        layout: "atlas",
        status: "published",
        revision: 0,
        mimeType: "image/png",
        byteSize: 700015,
        width: 1536,
        height: 768,
        sha256: "a".repeat(64),
        createdAt: "1970-01-01T00:00:00Z",
        updatedAt: "1970-01-01T00:00:00Z",
        imageUrl: null,
      },
    ];
    let uploadedImage = "";
    const writes: { path: string; body: Record<string, unknown> }[] = [];
    const unexpected: string[] = [];
    await page.route("**/api/v1/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
      const headers = {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "*",
      };
      const respond = (data: unknown, status = 200) =>
        route.fulfill({ status, headers, json: { data } });
      if (request.method() === "OPTIONS")
        return route.fulfill({ status: 204, headers });
      if (path === "/admin/me")
        return respond({
          id: "admin",
          username: "admin",
          displayName: "管理员",
          role: "admin",
        });
      if (path === "/admin/media/packs") return respond({ items: [] });
      if (path === "/admin/media")
        return respond({ items: [], total: 0, page: 0, size: 24 });
      if (path === "/admin/pets" && request.method() === "GET")
        return respond({ items: pets, total: pets.length, page: 0, size: 24 });
      if (
        path === "/admin/pets/character-dusk-star" &&
        request.method() === "PUT"
      ) {
        const input = request.postDataJSON();
        writes.push({ path, body: input });
        pets[0] = { ...pets[0]!, name: input.name, revision: 1 };
        return respond(pets[0]);
      }
      if (path === "/admin/pets" && request.method() === "POST") {
        const input = request.postDataJSON();
        writes.push({ path, body: input });
        uploadedImage = input.dataUrl;
        const item: AdminPet = {
          ...pets[0]!,
          id: "11111111-2222-4333-8444-555555555555",
          name: input.name,
          source: "uploaded",
          layout: input.layout,
          status: "draft",
          revision: 1,
        };
        pets.push(item);
        return respond(item, 201);
      }
      if (path === "/admin/pets/11111111-2222-4333-8444-555555555555/content")
        return respond({ dataUrl: uploadedImage });
      unexpected.push(request.method() + " " + path);
      return route.fulfill({
        status: 404,
        headers,
        json: { error: { safeMessage: "unexpected fixture" } },
      });
    });
    await page.goto("/admin.html#/media");
    await page.getByRole("button", { name: "聊天宠物", exact: true }).click();
    await expect(page.locator(".pet-card h3")).toHaveText("暮星");
    await expect(
      page.getByRole("button", { name: "下架宠物", exact: true }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "修改名字", exact: true }).click();
    await expect(page.locator(".pet-motion-preview .pet-atlas")).toBeVisible();
    await expect(page.locator("#admin-pet-file")).toHaveCount(0);
    await page.locator("#admin-pet-name").fill("暮星新名称");
    await page
      .getByRole("button", { name: "保存宠物名字", exact: true })
      .click();
    await expect(page.locator(".pet-card h3")).toHaveText("暮星新名称");
    expect(writes[0]).toEqual({
      path: "/admin/pets/character-dusk-star",
      body: { name: "暮星新名称", revision: 0 },
    });
    await page.getByRole("button", { name: "添加宠物", exact: true }).click();
    await page.locator("#admin-pet-layout").selectOption("atlas");
    await page
      .locator("#admin-pet-file")
      .setInputFiles(resolve("src/assets/pets/character-dusk-star.png"));
    await page.locator("#admin-pet-name").fill("上传八帧宠物");
    await expect(page.locator(".pet-motion-preview .pet-atlas")).toBeVisible();
    await expect(
      page.locator(".pet-motion-preview .pet-sprite"),
    ).not.toHaveClass(/is-single/);
    await page
      .getByRole("button", { name: "保存宠物草稿", exact: true })
      .click();
    await expect(page.locator(".pet-card h3")).toHaveText([
      "暮星新名称",
      "上传八帧宠物",
    ]);
    expect(writes[1]?.body.layout).toBe("atlas");
    expect(uploadedImage.length).toBeLessThanOrEqual(512 * 1024);
    await page.reload();
    await page.getByRole("button", { name: "聊天宠物", exact: true }).click();
    await page
      .locator(".pet-card")
      .filter({ hasText: "上传八帧宠物" })
      .getByRole("button", { name: "预览宠物", exact: true })
      .click();
    await expect(page.locator(".pet-motion-preview .pet-atlas")).toBeVisible();
    await expect(
      page.locator(".pet-motion-preview .pet-sprite"),
    ).not.toHaveClass(/is-single/);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(unexpected).toEqual([]);
  });
}
