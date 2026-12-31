import { mkdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test.setTimeout(60_000);

interface Notice {
  id: string;
  title: string;
  content: string;
  level: "info" | "important";
  actionLabel: string | null;
  actionUrl: string | null;
  published: boolean;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  dailyReminder?: boolean;
  sponsorship?: boolean;
}

async function fixture(page: Page, role = "admin") {
  await mockWorkspaceAccount(page);
  await page.addInitScript(() => {
    sessionStorage.setItem(
      "stellatalk:admin:session:v1",
      JSON.stringify({
        accessToken: "announcement-admin-ui-session",
        grantToken: "announcement-admin-ui-grant",
        expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        ownsAuthSession: true,
      }),
    );
  });
  const state = {
    item: null as Notice | null,
    readAt: null as string | null,
    publication: 0,
    reads: 0,
  };
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    if (!path.includes("announcements") && path !== "/admin/me")
      return route.fallback();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    const respond = (data: unknown, status = 200) =>
      route.fulfill({ headers, status, json: { data } });
    if (request.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    if (path === "/admin/me")
      return respond({
        id: "admin-ui",
        username: "operator",
        displayName: "管理员",
        role,
      });
    if (path.startsWith("/admin/announcements")) {
      expect(request.headers()["x-admin-grant"]).toBe(
        "announcement-admin-ui-grant",
      );
      if (request.method() === "GET")
        return respond({
          items: state.item ? [state.item] : [],
          total: state.item ? 1 : 0,
          page: 0,
          size: 20,
          totalPages: state.item ? 1 : 0,
        });
      if (request.method() === "POST" && path === "/admin/announcements") {
        state.item = {
          ...request.postDataJSON(),
          id: "notice-ui",
          published: false,
          publishedAt: null,
          createdAt: "2026-11-12T12:00:00Z",
          updatedAt: "2026-11-12T12:00:00Z",
        };
        return respond(state.item, 201);
      }
      if (path.endsWith("/publish") && state.item) {
        state.item.published = true;
        state.item.publishedAt = new Date(
          Date.UTC(2026, 10, 12, 13, state.publication++),
        ).toISOString();
        state.readAt = null;
        return respond(state.item);
      }
      if (path.endsWith("/withdraw") && state.item) {
        state.item.published = false;
        return respond(state.item);
      }
    }
    const item = state.item?.published
      ? {
          ...state.item,
          readAt: state.readAt,
          publicationVersion: state.publication,
        }
      : null;
    if (path === "/announcements")
      return respond({
        items: item ? [item] : [],
        total: item ? 1 : 0,
        page: 0,
        size: 20,
        totalPages: item ? 1 : 0,
        unreadCount: item && !state.readAt ? 1 : 0,
        dailyAnnouncement: item?.dailyReminder ? item : null,
      });
    if (path === "/announcements/notice-ui/read" && item) {
      expect(request.postDataJSON()).toEqual({
        publicationVersion: state.publication,
      });
      state.readAt = new Date().toISOString();
      state.reads++;
      return route.fulfill({ headers, status: 204 });
    }
    if (path === "/announcements/notice-ui" && item) return respond(item);
    return route.fulfill({
      headers,
      status: 404,
      json: {
        error: {
          code: "ANNOUNCEMENT_NOT_FOUND",
          safeMessage: "公告不存在或已撤下。",
        },
      },
    });
  });
  return state;
}

async function writeDraft(page: Page) {
  await page.getByRole("button", { name: "写公告", exact: true }).click();
  await page.getByLabel("标题", { exact: true }).fill("正式版 1.0.0 迁移说明");
  await page
    .getByLabel(/^正文/)
    .fill(
      "正式版现已准备好。\n请先导出并确认备份，再卸载测试版，安装正式版后导入。\n<img src=x onerror=alert(1)> 仅作为文字显示。",
    );
  await page.getByLabel("提醒级别").selectOption("important");
  await page.getByLabel("按钮文字（可选）").fill("查看官网");
  await page
    .getByLabel("按钮链接（HTTPS）")
    .fill("https://app.example.org/");
  await page.getByRole("button", { name: "预览效果" }).click();
  await expect(
    page.getByRole("region", { name: "公告预览" }).locator("img"),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "保存草稿", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "草稿已保存" }),
  ).toBeVisible();
}

async function publish(page: Page) {
  await page.getByRole("button", { name: "发布", exact: true }).click();
  await page.getByRole("button", { name: "确认发布", exact: true }).click();
  await expect(
    page.getByText("公告已发布，用户可在软件中接收和阅读。", { exact: true }),
  ).toBeVisible();
}

async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () =>
        Math.max(
          document.documentElement.scrollWidth,
          document.body.scrollWidth,
        ) <=
        innerWidth + 1,
    ),
  ).toBe(true);
}

test("草稿不投递，发布后提醒，阅读跨刷新保留，重新发布可再次接收", async ({
  page,
}) => {
  const state = await fixture(page);
  await page.goto("/admin.html#/announcements");
  await writeDraft(page);
  await page.goto("/announcements");
  await expect(page.getByText("暂时没有公告", { exact: true })).toBeVisible();
  await page.goto("/admin.html#/announcements");
  await publish(page);
  await page.goto("/chats");
  await expect(
    page.getByRole("complementary", { name: "未读系统公告" }),
  ).toBeVisible();
  const noticeBounds = await page.locator(".announcement-notice").boundingBox();
  const viewport = page.viewportSize()!;
  expect(
    Math.abs(noticeBounds!.x + noticeBounds!.width / 2 - viewport.width / 2),
  ).toBeLessThan(2);
  expect(
    Math.abs(noticeBounds!.y + noticeBounds!.height / 2 - viewport.height / 2),
  ).toBeLessThan(2);
  await page.getByRole("link", { name: /系统公告 · 1 条未读/ }).click();
  await expect(
    page.getByRole("heading", { name: "正式版 1.0.0 迁移说明" }),
  ).toBeVisible();
  await expect(page.locator(".announcement-detail img")).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "查看官网", exact: true }),
  ).toHaveAttribute("href", "https://app.example.org/");
  await expect.poll(() => state.reads).toBe(1);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "正式版 1.0.0 迁移说明" }),
  ).toBeVisible();
  expect(state.reads).toBe(1);
  await page.getByRole("link", { name: "全部公告", exact: true }).click();
  await expect(page.getByText("暂无未读公告", { exact: true })).toBeVisible();
  await page.goto("/chats");
  await expect(
    page.getByRole("complementary", { name: "未读系统公告" }),
  ).toHaveCount(0);
  await page.goto("/admin.html#/announcements");
  await page.getByRole("button", { name: "撤下公告", exact: true }).click();
  await page.getByRole("button", { name: "确认撤下", exact: true }).click();
  await expect(
    page.getByText("公告已撤下，用户将不再看到这条公告。", { exact: true }),
  ).toBeVisible();
  await publish(page);
  await page.goto("/chats");
  await expect(
    page.getByRole("complementary", { name: "未读系统公告" }),
  ).toBeVisible();
});

test("手机常驻公告居中、当天不重复", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page, "super_admin");
  await page.goto("/admin.html#/announcements");
  await page.getByRole("button", { name: "写公告", exact: true }).click();
  await page.getByLabel("标题", { exact: true }).fill("支持樱绊持续更新");
  await page.getByLabel(/^正文/).fill("感谢陪伴。");
  await page.locator("#announcement-daily-reminder").check();
  await page.getByRole("button", { name: "保存草稿", exact: true }).click();
  await expect(
    page.getByText("草稿已保存，确认发布后用户才会收到。", { exact: true }),
  ).toBeVisible();
  await publish(page);
  await page.goto("/chats");
  const popup = page.getByRole("dialog", {
    name: "支持樱绊持续更新",
    exact: true,
  });
  await expect(popup).toBeVisible();
  const bounds = await popup.boundingBox();
  expect(Math.abs(bounds!.x + bounds!.width / 2 - 195)).toBeLessThan(2);
  expect(Math.abs(bounds!.y + bounds!.height / 2 - 422)).toBeLessThan(2);
  await noOverflow(page);
  await page.screenshot({
    path: "artifacts/announcements/daily-sponsorship-mobile.png",
  });
  await popup
    .getByRole("button", { name: "今天不再提醒", exact: true })
    .click();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "支持樱绊持续更新" }),
  ).toHaveCount(0);
});

for (const width of [390, 320]) {
  test(`手机 ${width}px 公告管理、编辑和阅读布局`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const state = await fixture(page);
    await page.goto("/admin.html#/announcements");
    await page.getByRole("button", { name: "写公告", exact: true }).click();
    await page.getByLabel("标题", { exact: true }).fill("樱绊正式版本公告");
    await page.getByLabel(/^正文/).fill("先备份，再迁移。".repeat(50));
    await expect(
      page.getByRole("button", { name: "保存草稿", exact: true }),
    ).toBeInViewport();
    await noOverflow(page);
    await mkdir("artifacts/announcements", { recursive: true });
    await page.screenshot({
      path: `artifacts/announcements/admin-editor-${width}.png`,
    });
    await page.getByRole("button", { name: "保存草稿", exact: true }).click();
    await expect(
      page.getByText("草稿已保存，确认发布后用户才会收到。", { exact: true }),
    ).toBeVisible();
    await publish(page);
    await noOverflow(page);
    await page.screenshot({
      path: `artifacts/announcements/admin-list-${width}.png`,
    });
    await page.goto("/settings/data");
    await expect(
      page.locator('.settings-home a[href="/announcements"]'),
    ).toHaveCount(0);
    await page.goto("/chats");
    await page.getByRole("button", { name: "我的资料", exact: true }).click();
    const announcementEntry = page.locator(
      '.profile-links a[href="/announcements"]',
    );
    await expect(announcementEntry).toHaveCount(1);
    await expect(
      announcementEntry.getByLabel("1 条未读公告", { exact: true }),
    ).toBeVisible();
    await announcementEntry.click();
    await expect(
      page.getByRole("link", { name: /樱绊正式版本公告/ }),
    ).toBeVisible();
    await noOverflow(page);
    await page.screenshot({
      path: `artifacts/announcements/app-list-${width}.png`,
    });
    await page.getByRole("link", { name: /樱绊正式版本公告/ }).click();
    await expect(
      page.getByRole("heading", { name: "樱绊正式版本公告" }),
    ).toBeVisible();
    await expect.poll(() => state.reads).toBe(1);
    await noOverflow(page);
    await page.screenshot({
      path: `artifacts/announcements/app-detail-${width}.png`,
    });
  });
}
