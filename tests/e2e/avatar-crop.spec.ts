import { mkdir } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test.use({ viewport: { width: 320, height: 780 } });
test.setTimeout(120_000);

test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
  await mkdir("artifacts/avatar-crop", { recursive: true });
  await page.goto("/settings/personas", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("button", { name: "创建伙伴", exact: true }),
  ).toBeVisible({ timeout: 60_000 });
});

async function picture(page: Page) {
  const bytes = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 400;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#ff0000";
    context.fillRect(0, 0, 400, 400);
    context.fillStyle = "#0000ff";
    context.fillRect(400, 0, 400, 400);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  // A PNG distributed with a JPEG filename and MIME must still decode safely.
  return {
    name: "微信图片.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(bytes, "base64"),
  };
}

async function crop(page: Page, label: string) {
  const dialog = page.getByRole("dialog", { name: "裁剪头像", exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('input[type="range"]')).toHaveCount(0);
  const preview = dialog.getByLabel("头像裁剪预览", { exact: true });
  const area = (await preview.boundingBox())!;
  await page.mouse.move(area.x + area.width * 0.75, area.y + area.height / 2);
  await page.mouse.wheel(0, -Math.log(2) / 0.002);
  await expect
    .poll(async () => (await previewPixel(preview, 0.4))[2])
    .toBeGreaterThan(240);
  await page.mouse.move(area.x + area.width * 0.65, area.y + area.height / 2);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.05, area.y + area.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await expect
    .poll(async () => (await previewPixel(preview, 0.01))[2])
    .toBeGreaterThan(240);
  const bounds = await dialog.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320);
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await page.screenshot({ path: `artifacts/avatar-crop/${label}-320.png` });
  await dialog.getByRole("button", { name: "使用此头像", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

async function previewPixel(preview: Locator, x = 0.5, y = 0.5) {
  return preview.evaluate(
    (node, point) => {
      const canvas = node as HTMLCanvasElement;
      return [
        ...canvas
          .getContext("2d")!
          .getImageData(
            Math.min(511, Math.floor(point.x * 512)),
            Math.min(511, Math.floor(point.y * 512)),
            1,
            1,
          ).data,
      ];
    },
    { x, y },
  );
}

async function expectBlueAvatar(page: Page, selector: string) {
  const avatar = page.locator(selector);
  await expect(avatar).toHaveAttribute(
    "src",
    /^data:image\/(webp|png);base64,/,
  );
  const src = (await avatar.getAttribute("src"))!;
  const pixel = await avatar.evaluate(async (element) => {
    const image = element as HTMLImageElement;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data];
  });
  expect(pixel[2]).toBeGreaterThan(240);
  expect(pixel[0]).toBeLessThan(15);
  return src;
}

test("伙伴头像修正错误格式标注，可裁剪、取消并保存选定范围", async ({
  page,
}) => {
  await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "添加 AI", exact: true });
  await editor.getByLabel("伙伴的名字", { exact: true }).fill("裁剪伙伴");
  const file = await picture(page);
  await editor.getByLabel("AI 头像文件", { exact: true }).setInputFiles(file);
  await crop(page, "partner");
  const src = await expectBlueAvatar(page, ".persona-identity img");
  await editor.getByLabel("AI 头像文件", { exact: true }).setInputFiles(file);
  await expect(
    page.getByRole("dialog", { name: "裁剪头像", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor).toBeVisible();
  await expect(editor.locator(".persona-identity img")).toHaveAttribute(
    "src",
    src,
  );
  await editor.getByRole("button", { name: "保存伙伴", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "编辑裁剪伙伴", exact: true }).click();
  await expect(page.locator(".persona-identity img")).toHaveAttribute(
    "src",
    src,
  );
});

test("个人设置和群头像入口均使用共享裁剪", async ({ page }) => {
  const file = await picture(page);
  await page.goto("/settings/data", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "编辑个人资料", exact: true }).click();
  const editor = page.getByRole("dialog", {
    name: "编辑个人资料",
    exact: true,
  });
  await editor.getByLabel("我的头像文件", { exact: true }).setInputFiles(file);
  await crop(page, "personal-settings");
  await expectBlueAvatar(page, ".profile-avatar-editor img");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.goto("/spaces/new/edit", { waitUntil: "domcontentloaded" });
  await page.getByLabel("群聊头像文件", { exact: true }).setInputFiles(file);
  await crop(page, "group");
  await expectBlueAvatar(page, ".identity-row .user-avatar img");
});

test("主页资料内层裁剪可操作且取消只关闭裁剪", async ({ page }) => {
  const file = await picture(page);
  await page.goto("/profile", { waitUntil: "domcontentloaded" });
  const profile = page.locator(".profile-drawer");
  await expect(profile).toBeVisible();
  await profile
    .getByRole("button", { name: "修改个人资料", exact: true })
    .click();
  const editor = page.getByRole("dialog", {
    name: "编辑个人资料",
    exact: true,
  });
  await editor.getByLabel("我的头像文件", { exact: true }).setInputFiles(file);
  await crop(page, "personal-profile");
  const src = await expectBlueAvatar(page, ".my-avatar-button img");
  await editor.getByLabel("我的头像文件", { exact: true }).setInputFiles(file);
  await expect(
    page.getByRole("dialog", { name: "裁剪头像", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor).toBeVisible();
  await expect(editor.locator(".my-avatar-button img")).toHaveAttribute(
    "src",
    src,
  );
});

test("真实双指缩放保持触点位置，松开一指继续拖动且取消手势后可重试", async ({
  page,
}) => {
  await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
  const image = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 400;
    const context = canvas.getContext("2d")!;
    const pixels = context.createImageData(800, 400);
    for (let y = 0; y < 400; y++) {
      for (let x = 0; x < 800; x++) {
        const offset = (y * 800 + x) * 4;
        pixels.data[offset] = Math.round((x / 799) * 255);
        pixels.data[offset + 1] = Math.round((y / 399) * 255);
        pixels.data[offset + 3] = 255;
      }
    }
    context.putImageData(pixels, 0, 0);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  await page.getByLabel("AI 头像文件", { exact: true }).setInputFiles({
    name: "gradient.png",
    mimeType: "image/png",
    buffer: Buffer.from(image, "base64"),
  });
  const dialog = page.getByRole("dialog", { name: "裁剪头像", exact: true });
  const preview = dialog.getByLabel("头像裁剪预览", { exact: true });
  await expect(preview).toBeVisible();
  await expect(dialog.locator('input[type="range"]')).toHaveCount(0);
  const before = await previewPixel(preview, 0.6, 0.6);
  const beforeLeft = await previewPixel(preview, 0.25);
  const beforeRight = await previewPixel(preview, 0.75);
  const area = (await preview.boundingBox())!;
  const cx = area.x + area.width * 0.6;
  const cy = area.y + area.height * 0.6;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", {
    enabled: true,
    maxTouchPoints: 2,
  });
  const touch = (id: number, x: number, y: number) => ({
    id,
    x,
    y,
    radiusX: 2,
    radiusY: 2,
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [touch(1, cx - 25, cy), touch(2, cx + 25, cy)],
  });
  for (let step = 1; step <= 5; step++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        touch(1, cx - 25 - step * 5, cy),
        touch(2, cx + 25 + step * 5, cy),
      ],
    });
  }
  await expect
    .poll(async () => {
      const left = await previewPixel(preview, 0.25);
      const right = await previewPixel(preview, 0.75);
      return right[0]! - left[0]!;
    })
    .toBeLessThan((beforeRight[0]! - beforeLeft[0]!) * 0.6);
  const anchor = await previewPixel(preview, 0.6, 0.6);
  expect(Math.abs(anchor[0]! - before[0]!)).toBeLessThanOrEqual(2);
  expect(Math.abs(anchor[1]! - before[1]!)).toBeLessThanOrEqual(2);
  const center = await previewPixel(preview);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [touch(2, cx + 50, cy)],
  });
  expect(await previewPixel(preview)).toEqual(center);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [touch(1, cx - 70, cy - 20)],
  });
  await expect
    .poll(async () => (await previewPixel(preview))[0])
    .toBeGreaterThan(center[0]! + 3);
  await expect
    .poll(async () => (await previewPixel(preview))[1])
    .toBeGreaterThan(center[1]! + 6);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchCancel",
    touchPoints: [],
  });
  const cancelled = await previewPixel(preview);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [touch(3, cx, cy)],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [touch(3, cx + 20, cy + 20)],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await expect
    .poll(async () => (await previewPixel(preview))[0])
    .toBeLessThan(cancelled[0]! - 3);
  expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(1);
  await page.screenshot({ path: "artifacts/avatar-crop/touch-320.png" });
  await cdp.detach();
  await dialog.getByRole("button", { name: "重置位置", exact: true }).click();
  expect(await previewPixel(preview, 0.6, 0.6)).toEqual(before);
  await dialog.getByRole("button", { name: "使用此头像", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("裁剪支持键盘缩放移动、边界限制及焦点循环", async ({ page }) => {
  await page.getByRole("button", { name: "创建伙伴", exact: true }).click();
  await page
    .getByLabel("AI 头像文件", { exact: true })
    .setInputFiles(await picture(page));
  const dialog = page.getByRole("dialog", { name: "裁剪头像", exact: true });
  const preview = dialog.getByLabel("头像裁剪预览", { exact: true });
  await preview.focus();
  for (let i = 0; i < 30; i++) await preview.press("+");
  for (let i = 0; i < 25; i++) await preview.press("Shift+ArrowLeft");
  expect((await previewPixel(preview, 0.01))[2]).toBeGreaterThan(240);
  expect((await previewPixel(preview, 0.99))[3]).toBe(255);
  await preview.press("0");
  expect((await previewPixel(preview, 0.01))[0]).toBeGreaterThan(240);
  expect((await previewPixel(preview, 0.99))[2]).toBeGreaterThan(240);
  const close = dialog.getByRole("button", {
    name: "取消头像裁剪",
    exact: true,
  });
  await close.focus();
  await page.keyboard.press("Tab");
  await expect(preview).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "使用此头像", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("dialog", { name: "添加 AI", exact: true }),
  ).toBeVisible();
});
