import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";
import type { CatalogItem } from "../../src/admin/catalog-api";

const personality = {
  id: "youyou",
  name: "幽幽",
  audience: "male",
  category: "fantasy",
  genre: "幽灵陪伴",
  avatar: "✨",
  tagline: "原始性格简介",
  description: "保留简介",
  systemPrompt: "原始角色性格正文。",
  temperature: 0.7,
} as const;
const theme = {
  schemaVersion: 1,
  id: "theme-ocean",
  name: "海风",
  mode: "light",
  colors: { background: "#eaf5f5", text: "#173b3b", accent: "#177777" },
  effect: "none",
  radius: 18,
};

for (const width of [320, 390, 1280]) {
  test(`${width}px 管理员编辑性格、新增主题、确认发布与冲突保护`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 844 });
    const entries: CatalogItem[] = [
      {
        id: "youyou",
        kind: "personalities",
        name: "幽幽",
        status: "published",
        revision: 0,
        builtin: true,
        available: true,
        payload: personality,
        updatedAt: null,
      },
    ];
    let conflict = false;
    await page.addInitScript(() =>
      sessionStorage.setItem(
        "stellatalk:admin:session:v1",
        JSON.stringify({
          accessToken: "catalog-test",
          grantToken: "catalog-grant",
          expiresAt: new Date(Date.now() + 1800000).toISOString(),
          ownsAuthSession: true,
        }),
      ),
    );
    await page.route("**/api/v1/**", async (route) => {
      const request = route.request(),
        path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
      const headers = {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "*",
      };
      if (request.method() === "OPTIONS")
        return route.fulfill({ headers, status: 204 });
      const respond = (data: unknown, status = 200) =>
        route.fulfill({ headers, status, json: { data } });
      if (path === "/admin/me")
        return respond({
          id: "catalog-admin",
          role: "admin",
          username: "admin",
          displayName: "内容管理员",
        });
      const match =
        /^\/admin\/catalog\/(personalities|themes)(?:\/([^/]+))?(?:\/(publish|withdraw))?$/.exec(
          path,
        );
      if (match) {
        expect(request.headers()["x-admin-grant"]).toBe("catalog-grant");
        const kind = match[1] as CatalogItem["kind"],
          id = match[2],
          action = match[3];
        if (request.method() === "GET")
          return respond(entries.filter((item) => item.kind === kind));
        const body = request.postDataJSON();
        if (request.method() === "POST" && !id) {
          const value: CatalogItem = {
            id: body.payload.id,
            kind,
            name: body.payload.name,
            payload: body.payload,
            status: "draft",
            revision: 1,
            available: false,
            builtin: false,
            updatedAt: new Date().toISOString(),
          };
          entries.push(value);
          return respond(value, 201);
        }
        const item = entries.find(
          (item) => item.kind === kind && item.id === id,
        )!;
        if (conflict) {
          conflict = false;
          return route.fulfill({
            headers,
            status: 409,
            json: {
              error: {
                code: "CATALOG_CONFLICT",
                safeMessage: "内容已被其他管理员修改，请刷新。",
              },
            },
          });
        }
        expect(body.revision).toBe(item.revision);
        item.revision++;
        if (action) {
          item.status = action === "publish" ? "published" : "withdrawn";
          item.available = action === "publish";
        } else {
          item.payload = body.payload;
          item.name = body.payload.name;
          item.status = "draft";
        }
        return respond(item);
      }
      return route.fulfill({
        headers,
        status: 404,
        json: { error: { code: "NOT_FOUND", safeMessage: "fixture" } },
      });
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/admin.html#/catalog");
    await expect(
      page.getByRole("heading", { name: "性格与主题", exact: true }),
    ).toBeVisible({ timeout: 20_000 });
    await page
      .getByRole("button", { name: "编辑性格 幽幽", exact: true })
      .click();
    let editor = page.getByRole("dialog", { name: "编辑性格", exact: true });
    await expect(editor.getByLabel(/性格正文/)).toHaveValue(
      personality.systemPrompt,
    );
    await editor.getByLabel("性格名称", { exact: true }).fill("幽幽新版");
    await expect(
      editor.getByRole("button", { name: "保存草稿", exact: true }),
    ).toBeInViewport();
    await editor.getByRole("button", { name: "保存草稿", exact: true }).click();
    await expect(editor).toHaveCount(0);
    await expect(
      page.getByText("新版待发布，用户仍可选择之前的版本。", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "发布", exact: true }).click();
    await page.getByRole("button", { name: "确认发布", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(entries[0]!.status).toBe("published");
    await page
      .getByRole("button", { name: "编辑性格 幽幽新版", exact: true })
      .click();
    conflict = true;
    await page.getByRole("button", { name: "保存草稿", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "保存草稿", exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("button", { name: "关闭并刷新内容", exact: true })
      .click();
    await page.getByRole("button", { name: "公共主题", exact: true }).click();
    await expect(page.locator(".catalog-item")).toHaveCount(0);
    await page.getByRole("button", { name: "新增主题", exact: true }).click();
    editor = page.getByRole("dialog", { name: "新增主题", exact: true });
    await editor.getByLabel("主题名称", { exact: true }).fill("新海风主题");
    await editor.getByLabel("主色颜色", { exact: true }).fill("#177777");
    await expect(
      editor.getByRole("button", { name: "保存草稿", exact: true }),
    ).toBeInViewport();
    await mkdir("artifacts/admin-catalog", { recursive: true });
    await page.screenshot({
      path: `artifacts/admin-catalog/theme-editor-${width}.png`,
      fullPage: true,
    });
    await editor.getByRole("button", { name: "保存草稿", exact: true }).click();
    await expect(editor).toHaveCount(0);
    await page.getByRole("button", { name: "发布", exact: true }).click();
    await page.getByRole("button", { name: "确认发布", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(entries.filter((item) => item.kind === "themes")).toHaveLength(1);
    for (const id of ["light", "dark", "starry", "sakura"])
      expect(entries.some((item) => item.id === id)).toBe(false);
    expect(
      await page
        .locator(".admin-app")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
    await page.screenshot({
      path: `artifacts/admin-catalog/published-${width}.png`,
      fullPage: true,
    });
  });
}

test("320px 客户端读取公共性格及主题，保存副本后刷新保持", async ({ page }) => {
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.route(
    "**/media-packs/catalog/personalities/manifest.json",
    (route) =>
      route.fulfill({
        json: {
          version: 1,
          items: [
            {
              ...personality,
              id: "personality-admin",
              name: "后台新角色",
              systemPrompt: "管理员发布的完整角色原文。",
            },
          ],
        },
        headers: { "access-control-allow-origin": "*" },
      }),
  );
  await page.route("**/media-packs/catalog/themes/manifest.json", (route) =>
    route.fulfill({
      json: { version: 1, items: [theme] },
      headers: { "access-control-allow-origin": "*" },
    }),
  );
  await page.goto("/settings/personas");
  await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
  await page
    .getByRole("dialog", { name: "添加 AI", exact: true })
    .getByLabel("伙伴的名字", { exact: true })
    .fill("保留当前姓名");
  await page.getByRole("button", { name: "编辑性格", exact: true }).click();
  await page.getByRole("button", { name: "选择基础性格", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "基础性格", exact: true });
  await picker.getByRole("radio", { name: "后台新角色", exact: true }).check();
  await picker
    .getByRole("button", { name: "应用后台新角色", exact: true })
    .click();
  await expect(page.getByLabel("角色提示词", { exact: true })).toHaveValue(
    "管理员发布的完整角色原文。",
  );
  await page.goto("/settings/data");
  await page.locator(".appearance-panel > summary").click();
  await page.locator(".shared-theme-gallery > summary").click();
  await page
    .getByRole("button", { name: "保存并应用公共主题 海风", exact: true })
    .click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-custom-theme",
    "shared-theme-ocean",
  );
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute(
    "data-custom-theme",
    "shared-theme-ocean",
  );
  if (await page.locator(".appearance-panel > summary").count())
    await page.locator(".appearance-panel > summary").click();
  await page.getByLabel("管理主题 海风", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "编辑主题 海风", exact: true }),
  ).toBeVisible();
});
