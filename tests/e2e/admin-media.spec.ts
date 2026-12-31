import { createHash } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { AdminMedia, AdminMediaInput } from "../../src/admin/types";

const accessToken = "admin-media-e2e-access";
const grantToken = "admin-media-e2e-grant";
const mediaId = "11111111-2222-4333-8444-555555555555";
const tinyPng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=";
const packs = [
  { id: "character-dusk-star", name: "暮星", imageCount: 10, stickerCount: 10 },
  { id: "character-maple-witch", name: "枫绒", imageCount: 8, stickerCount: 6 },
];

function fixtureItem(overrides: Partial<AdminMedia> = {}): AdminMedia {
  return {
    id: mediaId,
    packId: "character-dusk-star",
    kind: "sticker",
    name: "开心地打招呼",
    category: "日常",
    tags: ["开心", "你好"],
    status: "draft",
    revision: 1,
    mimeType: "image/png",
    byteSize: 68,
    width: 1,
    height: 1,
    sha256: "a".repeat(64),
    createdAt: "2026-11-16T02:00:00Z",
    updatedAt: "2026-11-16T02:00:00Z",
    url: null,
    ...overrides,
  };
}

async function mockMediaApi(
  page: Page,
  options: { seeded?: boolean; listFailures?: number } = {},
) {
  const state = {
    item: options.seeded
      ? fixtureItem()
      : (undefined as AdminMedia | undefined),
    dataUrl: tinyPng,
    mutations: [] as string[],
    saves: [] as AdminMediaInput[],
    revisionInputs: [] as number[],
    listQueries: [] as Record<string, string>[],
    listFailures: options.listFailures ?? 0,
    updateFailure: 0,
    createFailures: new Map<string, number>(),
    contentRequests: 0,
  };
  await page.addInitScript(
    ({ access, grant }) => {
      sessionStorage.setItem(
        "stellatalk:admin:session:v1",
        JSON.stringify({
          accessToken: access,
          grantToken: grant,
          expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
          ownsAuthSession: true,
        }),
      );
    },
    { access: accessToken, grant: grantToken },
  );
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/u, "");
    const method = request.method();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
    expect(request.headers().authorization).toBe(`Bearer ${accessToken}`);
    expect(request.headers()["x-admin-grant"]).toBe(grantToken);
    const respond = (data: unknown, status = 200) =>
      route.fulfill({ headers, status, json: { data } });
    const reject = (status: number, code: string, safeMessage: string) =>
      route.fulfill({
        headers,
        status,
        json: { error: { code, safeMessage } },
      });
    if (path === "/admin/me")
      return respond({
        id: "media-admin",
        username: "operator",
        displayName: "素材管理员",
        role: "admin",
      });
    if (path === "/admin/media/packs") return respond({ items: packs });
    if (path === "/admin/media" && method === "GET") {
      state.listQueries.push(Object.fromEntries(url.searchParams));
      if (state.listFailures-- > 0)
        return reject(
          503,
          "SERVICE_UNAVAILABLE",
          "素材服务暂时不可用，请重试。",
        );
      const match =
        state.item &&
        (!url.searchParams.get("packId") ||
          url.searchParams.get("packId") === state.item.packId) &&
        (!url.searchParams.get("kind") ||
          url.searchParams.get("kind") === state.item.kind) &&
        (!url.searchParams.get("status") ||
          url.searchParams.get("status") === state.item.status) &&
        (!url.searchParams.get("q") ||
          `${state.item.name} ${state.item.tags.join(" ")}`.includes(
            url.searchParams.get("q")!,
          ));
      return respond({
        items: match ? [state.item] : [],
        total: match ? 1 : 0,
        page: Number(url.searchParams.get("page") || 0),
        size: 24,
      });
    }
    if (path === `/admin/media/${mediaId}/content`) {
      state.contentRequests++;
      return respond({ dataUrl: state.dataUrl });
    }
    if (path === "/admin/media" && method === "POST") {
      const input = request.postDataJSON() as AdminMediaInput;
      expect(request.headers()["content-type"]).toContain("application/json");
      expect(input.dataUrl).toMatch(/^data:image\/(?:webp|png|jpeg);base64,/u);
      const bytes = Buffer.from(input.dataUrl!.split(",")[1]!, "base64");
      expect(bytes.length).toBeLessThanOrEqual(140 * 1024);
      state.dataUrl = input.dataUrl!;
      state.saves.push(input);
      const failures = state.createFailures.get(input.name) ?? 0;
      if (failures > 0) {
        state.createFailures.set(input.name, failures - 1);
        return reject(503, "SERVICE_UNAVAILABLE", "这张素材保存失败，请重试。");
      }
      state.mutations.push("create");
      state.item = fixtureItem({
        ...input,
        byteSize: bytes.length,
        mimeType: input.dataUrl!.slice(5, input.dataUrl!.indexOf(";")),
        sha256: createHash("sha256").update(bytes).digest("hex"),
        width: 1600,
        height: 1067,
      });
      return respond(state.item, 201);
    }
    if (path === `/admin/media/${mediaId}` && method === "PUT" && state.item) {
      const input = request.postDataJSON() as AdminMediaInput;
      state.saves.push(input);
      state.revisionInputs.push(input.revision!);
      if (state.updateFailure) {
        const failure = state.updateFailure;
        state.updateFailure = 0;
        if (failure === 409) {
          state.item = {
            ...state.item,
            name: "另一位管理员的修改",
            revision: state.item.revision + 1,
          };
          return reject(409, "MEDIA_CONFLICT", "素材已被更新，请刷新后重试。");
        }
        return reject(failure, "SERVICE_UNAVAILABLE", "保存暂时失败，请重试。");
      }
      expect(input.revision).toBe(state.item.revision);
      if (input.dataUrl) state.dataUrl = input.dataUrl;
      state.item = {
        ...state.item,
        ...input,
        revision: state.item.revision + 1,
      };
      state.mutations.push("update");
      return respond(state.item);
    }
    const action = /^\/admin\/media\/[^/]+\/(publish|withdraw)$/u.exec(
      path,
    )?.[1];
    if (action && method === "POST" && state.item) {
      const input = request.postDataJSON() as { revision: number };
      expect(input.revision).toBe(state.item.revision);
      state.revisionInputs.push(input.revision);
      state.mutations.push(action);
      state.item = {
        ...state.item,
        status: action === "publish" ? "published" : "withdrawn",
        revision: state.item.revision + 1,
        url:
          action === "publish"
            ? `/media-packs/${state.item.packId}/stickers/admin-${mediaId}.webp?v=${state.item.sha256.slice(0, 12)}`
            : null,
      };
      return respond(state.item);
    }
    if (
      path === `/admin/media/${mediaId}` &&
      method === "DELETE" &&
      state.item
    ) {
      expect(Number(url.searchParams.get("revision"))).toBe(
        state.item.revision,
      );
      expect(state.item.status).not.toBe("published");
      state.revisionInputs.push(state.item.revision);
      state.mutations.push("delete");
      state.item = undefined;
      return route.fulfill({ status: 204, headers });
    }
    return reject(404, "NOT_FOUND", "测试接口不存在。");
  });
  return state;
}

async function visit(page: Page) {
  await page.goto("/admin.html#/media", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", { name: "素材管理", exact: true }),
  ).toBeVisible();
}

async function noHorizontalOverflow(page: Page, dialog?: Locator) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual((await page.viewportSize())!.width + 1);
  if (dialog) {
    const sizes = await dialog.evaluate((element) => ({
      width: element.clientWidth,
      scroll: element.scrollWidth,
    }));
    expect(sizes.scroll).toBeLessThanOrEqual(sizes.width + 1);
  }
}

async function pngFixture(page: Page) {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 2400;
    canvas.height = 1600;
    const context = canvas.getContext("2d")!;
    const gradient = context.createLinearGradient(0, 0, 2400, 1600);
    gradient.addColorStop(0, "#f8dce8");
    gradient.addColorStop(1, "#6d8ed4");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 2400, 1600);
    for (let index = 0; index < 150; index++) {
      context.fillStyle = `hsl(${(index * 37) % 360} 50% 70%)`;
      context.beginPath();
      context.arc(
        (index * 149) % 2400,
        (index * 211) % 1600,
        15 + (index % 45),
        0,
        2 * Math.PI,
      );
      context.fill();
    }
    return canvas.toDataURL("image/png");
  });
  return {
    name: "开心招呼.png",
    mimeType: "image/png",
    buffer: Buffer.from(dataUrl.split(",")[1]!, "base64"),
  };
}

for (const viewport of [
  { width: 320, height: 720 },
  { width: 390, height: 844 },
  { width: 1440, height: 1000 },
]) {
  test(`素材导航、库存和编辑弹窗在 ${viewport.width}px 无横向溢出`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await mockMediaApi(page, { seeded: true });
    await visit(page);
    await expect(
      page.locator('.admin-app a[href$="#/media"]:visible').first(),
    ).toBeVisible();
    await page.getByRole("button", { name: "内置素材", exact: true }).click();
    await page.locator(".admin-media-builtins summary").click();
    await expect(page.locator(".admin-media-builtins")).toContainText(
      "10 图片 · 10 表情",
    );
    await page.getByRole("button", { name: "图片与表情", exact: true }).click();
    await expect(page.locator(".admin-media-item")).toContainText(
      "开心地打招呼",
    );
    await noHorizontalOverflow(page);
    await page.screenshot({
      path: testInfo.outputPath(`media-list-${viewport.width}.png`),
      fullPage: true,
    });
    if (viewport.width < 600) {
      await page.locator(".admin-media-item").scrollIntoViewIfNeeded();
      await page.screenshot({
        path: testInfo.outputPath(`media-item-${viewport.width}.png`),
        fullPage: true,
      });
    }
    await page.getByRole("button", { name: "添加素材", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "添加素材", exact: true });
    await expect(editor).toBeVisible();
    await expect(
      editor.getByRole("button", { name: "保存草稿", exact: true }),
    ).toBeInViewport();
    await noHorizontalOverflow(page, editor);
    await page.screenshot({
      path: testInfo.outputPath(`media-editor-${viewport.width}.png`),
      fullPage: true,
    });
  });
}

test("批量上传读取完整文件名，部分失败后仅重试未保存项", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.addInitScript(() => {
    Object.defineProperty(AbortSignal, "any", {
      configurable: true,
      value: undefined,
    });
    Object.defineProperty(AbortSignal, "timeout", {
      configurable: true,
      value: undefined,
    });
  });
  const state = await mockMediaApi(page);
  state.createFailures.set("需要 重试-猫咪", 1);
  await visit(page);
  await page.getByRole("button", { name: "添加素材", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "添加素材", exact: true });
  const images = await page.evaluate(() =>
    ["#feccdd", "#ccddfe", "#ddfecc"].map((color) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 64;
      const context = canvas.getContext("2d")!;
      context.fillStyle = color;
      context.fillRect(0, 0, 64, 64);
      return canvas.toDataURL("image/png");
    }),
  );
  const names = ["开心-猫咪_午后", "需要 重试-猫咪", "晚安"];
  await editor.locator('input[type="file"]').setInputFiles(
    images.map((dataUrl, index) => ({
      name: `${names[index]}.png`,
      mimeType: "image/png",
      buffer: Buffer.from(dataUrl.split(",")[1]!, "base64"),
    })),
  );
  await editor.getByLabel("统一分类", { exact: true }).fill("日常");
  await editor
    .getByRole("button", { name: "保存 3 张草稿", exact: true })
    .click();
  await expect(editor.locator(".admin-media-batch-summary")).toContainText(
    "已保存 2 / 3",
  );
  await expect(editor.locator('[data-status="error"]')).toContainText(
    "需要 重试-猫咪",
  );
  await expect(
    editor.getByRole("button", { name: "重试未保存项", exact: true }),
  ).toBeEnabled();
  await noHorizontalOverflow(page, editor);
  await page.screenshot({
    path: testInfo.outputPath("media-batch-retry-320.png"),
    fullPage: true,
  });
  await editor
    .locator('[data-status="error"]')
    .getByRole("button", { name: "重试", exact: true })
    .click();
  await expect(editor.locator(".admin-media-batch-summary")).toContainText(
    "已保存 3 / 3",
  );
  expect(state.saves.map((input) => input.name)).toEqual([...names, names[1]]);
  expect(state.saves.map((input) => input.tags)).toEqual(
    [...names, names[1]].map((name) => [name]),
  );
  expect(state.mutations).toEqual(["create", "create", "create"]);
  await editor.getByRole("button", { name: "完成", exact: true }).click();
  await expect(editor).toBeHidden();
});

test("真实浏览器压缩上传后完成私有预览、明确发布、下架、编辑与删除", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await mockMediaApi(page);
  await visit(page);
  await page.getByRole("button", { name: "添加素材", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "添加素材", exact: true });
  const png = await pngFixture(page);
  await editor.locator('input[type="file"]').setInputFiles(png);
  const image = editor.getByAltText("待保存的素材预览", { exact: true });
  await expect(image).toBeVisible();
  await expect
    .poll(() =>
      image.evaluate((element: HTMLImageElement) => element.naturalWidth),
    )
    .toBeGreaterThan(0);
  const prepared = await image.getAttribute("src");
  expect(prepared).toMatch(/^data:image\/(?:webp|png);base64,/u);
  expect(
    Buffer.from(prepared!.split(",")[1]!, "base64").length,
  ).toBeLessThanOrEqual(140 * 1024);
  expect(
    await image.evaluate((element: HTMLImageElement) => element.naturalWidth),
  ).toBeLessThanOrEqual(1600);
  await editor
    .getByLabel("所属角色", { exact: true })
    .selectOption("character-dusk-star");
  await editor.getByLabel("素材类型", { exact: true }).selectOption("sticker");
  await editor.getByLabel("名称", { exact: true }).fill("开心地打招呼");
  await editor.getByLabel("分类", { exact: true }).fill("日常");
  await editor
    .getByLabel("标签（最多 24 个）", { exact: true })
    .fill("开心，你好，开心");
  await noHorizontalOverflow(page, editor);
  await page.screenshot({
    path: testInfo.outputPath("media-upload-preview-390.png"),
    fullPage: true,
  });
  await editor.getByRole("button", { name: "保存草稿", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(page.locator(".admin-media-item")).toContainText("草稿");
  expect(state.mutations).toEqual(["create"]);
  expect(state.saves[0]).toMatchObject({
    kind: "sticker",
    tags: ["开心", "你好"],
  });
  expect(state.saves[0]!.revision).toBeUndefined();
  await page.getByRole("button", { name: "预览", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "素材预览", exact: true });
  await expect(
    preview.getByAltText("开心地打招呼", { exact: true }),
  ).toBeVisible();
  expect(state.contentRequests).toBe(1);
  await preview.getByRole("button", { name: "关闭弹窗", exact: true }).click();
  await page.getByRole("button", { name: "发布", exact: true }).click();
  const publish = page.getByRole("dialog", {
    name: "确认发布素材",
    exact: true,
  });
  await expect(publish).toBeVisible();
  expect(state.mutations).toEqual(["create"]);
  await noHorizontalOverflow(page, publish);
  await page.screenshot({
    path: testInfo.outputPath("media-publish-confirm-390.png"),
    fullPage: true,
  });
  await publish.getByRole("button", { name: "确认发布", exact: true }).click();
  await expect(
    page.locator(".admin-media-item .admin-media-status"),
  ).toHaveText("已发布");
  await expect(
    page.getByRole("button", { name: "编辑", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "删除", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "下架", exact: true }).click();
  await page
    .getByRole("dialog", { name: "确认下架素材", exact: true })
    .getByRole("button", { name: "确认下架", exact: true })
    .click();
  await expect(
    page.locator(".admin-media-item .admin-media-status"),
  ).toHaveText("已下架");
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "编辑素材", exact: true });
  await expect(
    edit.getByAltText("待保存的素材预览", { exact: true }),
  ).toBeVisible();
  await edit.getByLabel("名称", { exact: true }).fill("开心地再次打招呼");
  await edit.getByRole("button", { name: "保存草稿", exact: true }).click();
  await expect(edit).toBeHidden();
  expect(state.saves[1]).toMatchObject({
    revision: 3,
    name: "开心地再次打招呼",
  });
  expect(state.saves[1]!.dataUrl).toBeUndefined();
  await page.getByRole("button", { name: "删除", exact: true }).click();
  let deletion = page.getByRole("dialog", {
    name: "确认删除素材",
    exact: true,
  });
  await deletion.getByRole("button", { name: "取消", exact: true }).click();
  expect(state.mutations).toEqual(["create", "publish", "withdraw", "update"]);
  await page.getByRole("button", { name: "删除", exact: true }).click();
  deletion = page.getByRole("dialog", { name: "确认删除素材", exact: true });
  await deletion.getByRole("button", { name: "确认删除", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "还没有后台添加的素材", exact: true }),
  ).toBeVisible();
  expect(state.mutations).toEqual([
    "create",
    "publish",
    "withdraw",
    "update",
    "delete",
  ]);
  expect(state.revisionInputs).toEqual([1, 2, 3, 4]);
});

test("并发409保留编辑内容并阻止覆盖，刷新后用最新版本继续编辑", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await mockMediaApi(page, { seeded: true });
  await visit(page);
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "编辑素材", exact: true });
  await editor.getByLabel("名称", { exact: true }).fill("我尚未提交的新名称");
  state.updateFailure = 409;
  await editor.getByRole("button", { name: "保存草稿", exact: true }).click();
  await expect(editor.getByRole("alert")).toContainText("当前编辑尚未提交");
  await expect(editor.getByLabel("名称", { exact: true })).toHaveValue(
    "我尚未提交的新名称",
  );
  await expect(
    editor.getByRole("button", { name: "保存草稿", exact: true }),
  ).toBeDisabled();
  expect(state.mutations).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath("media-conflict-retained-390.png"),
    fullPage: true,
  });
  await editor
    .getByRole("button", { name: "关闭并刷新列表", exact: true })
    .click();
  await expect(page.locator(".admin-media-item")).toContainText(
    "另一位管理员的修改",
  );
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await editor
    .getByLabel("名称", { exact: true })
    .fill("核对后重新提交的新名称");
  await editor.getByRole("button", { name: "保存草稿", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(page.locator(".admin-media-item")).toContainText(
    "核对后重新提交的新名称",
  );
  expect(state.revisionInputs).toEqual([1, 2]);
});

test("服务端列表和保存错误可重试，失败不清空草稿或误报成功", async ({
  page,
}) => {
  const state = await mockMediaApi(page, { seeded: true, listFailures: 1 });
  await visit(page);
  await expect(
    page.getByRole("heading", { name: "素材列表暂时无法读取", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("还没有后台添加的素材", { exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "重新加载", exact: true }).click();
  await expect(page.locator(".admin-media-item")).toContainText("开心地打招呼");
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "编辑素材", exact: true });
  await editor.getByLabel("名称", { exact: true }).fill("网络失败后保留的草稿");
  state.updateFailure = 503;
  await editor.getByRole("button", { name: "保存草稿", exact: true }).click();
  await expect(editor.getByRole("alert")).toHaveText("保存暂时失败，请重试。");
  await expect(editor.getByLabel("名称", { exact: true })).toHaveValue(
    "网络失败后保留的草稿",
  );
  expect(state.mutations).toEqual([]);
  await expect(
    editor.getByRole("button", { name: "保存草稿", exact: true }),
  ).toBeEnabled();
  await editor.getByRole("button", { name: "保存草稿", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(page.locator(".admin-media-item")).toContainText(
    "网络失败后保留的草稿",
  );
  expect(state.mutations).toEqual(["update"]);
});
