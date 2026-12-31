import { expect, test } from "@playwright/test";

test("独立后台 APK 实际资产支持公告草稿、预览、发布与撤下", async ({
  page,
}, testInfo) => {
  const preview = process.env.ADMIN_STANDALONE_PREVIEW_URL;
  test.skip(!preview, "需要从实际后台 APK 提取的资产预览地址");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    sessionStorage.setItem(
      "stellatalk:admin:session:v1",
      JSON.stringify({
        accessToken: "packaged-announcements-test-access",
        grantToken: "packaged-announcements-test-grant",
        expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        ownsAuthSession: true,
      }),
    );
  });
  let announcement: Record<string, unknown> | undefined;
  const mutations: string[] = [];
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (request.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    expect(request.headers().authorization).toBe(
      "Bearer packaged-announcements-test-access",
    );
    expect(request.headers()["x-admin-grant"]).toBe(
      "packaged-announcements-test-grant",
    );
    const respond = (data: unknown, status = 200) =>
      route.fulfill({ headers, status, json: { data } });
    if (path === "/admin/me")
      return respond({
        id: "packaged-admin",
        username: "operator",
        displayName: "管理员",
        role: "admin",
      });
    if (path === "/admin/announcements" && request.method() === "GET")
      return respond({
        items: announcement ? [announcement] : [],
        total: announcement ? 1 : 0,
        page: 0,
        size: 20,
        totalPages: announcement ? 1 : 0,
      });
    if (path === "/admin/announcements" && request.method() === "POST") {
      announcement = {
        ...request.postDataJSON(),
        id: "packaged-notice",
        published: false,
        publishedAt: null,
        createdAt: "2026-11-12T15:00:00Z",
        updatedAt: "2026-11-12T15:00:00Z",
      };
      mutations.push("draft");
      return respond(announcement, 201);
    }
    if (
      path === "/admin/announcements/packaged-notice/publish" &&
      announcement
    ) {
      announcement.published = true;
      announcement.publishedAt = "2026-11-12T15:01:00Z";
      mutations.push("publish");
      return respond(announcement);
    }
    if (
      path === "/admin/announcements/packaged-notice/withdraw" &&
      announcement
    ) {
      announcement.published = false;
      mutations.push("withdraw");
      return respond(announcement);
    }
    return route.fulfill({ headers, status: 404, json: {} });
  });
  await page.goto(new URL("/#/announcements", preview!).href);
  await expect(
    page.getByRole("heading", { name: "公告管理", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "写公告", exact: true }).click();
  await page.getByLabel("标题", { exact: true }).fill("正式版安装提醒");
  await page
    .getByLabel(/^正文/)
    .fill(
      "请先备份，再安装正式版。\n<img src=x onerror=alert(1)> 仅作为文本展示。",
    );
  await page.getByLabel("按钮文字（可选）").fill("前往官网");
  await page
    .getByLabel("按钮链接（HTTPS）")
    .fill("https://app.example.org/");
  await page.getByRole("button", { name: "预览效果", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "公告预览", exact: true }).locator("img"),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "保存草稿", exact: true }),
  ).toBeInViewport();
  await page.getByRole("button", { name: "保存草稿", exact: true }).click();
  await expect(
    page.getByText("草稿已保存，确认发布后用户才会收到。", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "发布", exact: true }).click();
  expect(mutations).toEqual(["draft"]);
  await page.getByRole("button", { name: "确认发布", exact: true }).click();
  await expect(
    page.getByText("公告已发布，用户可在软件中接收和阅读。", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("packaged-announcement-published-390.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "撤下公告", exact: true }).click();
  await page.getByRole("button", { name: "确认撤下", exact: true }).click();
  await expect(
    page.getByText("公告已撤下，用户将不再看到这条公告。", { exact: true }),
  ).toBeVisible();
  expect(mutations).toEqual(["draft", "publish", "withdraw"]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
});
