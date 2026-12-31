import { mkdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";
import type {
  FeedbackMessage,
  FeedbackThread,
} from "../../src/core/feedback/types";

async function fixture(page: Page) {
  await mockWorkspaceAccount(page);
  await page.addInitScript(() => {
    sessionStorage.setItem(
      "stellatalk:admin:session:v1",
      JSON.stringify({
        accessToken: "feedback-admin-token",
        grantToken: "feedback-admin-grant",
        expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        ownsAuthSession: true,
      }),
    );
  });
  const state = {
    messages: [] as FeedbackMessage[],
    unread: 0,
    failNext: true,
    attempts: [] as string[],
  };
  const thread = (): FeedbackThread => ({
    id: "feedback-ui",
    userId: "workspace-ui-test",
    username: "workspace-test",
    displayName: "我",
    preview: state.messages.at(-1)?.body ?? "",
    createdAt: "2026-11-14T10:00:00Z",
    updatedAt: "2026-11-14T10:01:00Z",
    lastSenderRole: state.messages.at(-1)?.senderRole ?? "user",
    messageCount: state.messages.length,
    unreadCount: state.unread,
    needsReply: state.messages.at(-1)?.senderRole !== "admin",
  });
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    if (!path.includes("feedback") && path !== "/admin/me")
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
        id: "feedback-admin",
        username: "operator",
        displayName: "管理员",
        role: "admin",
      });
    const admin = path.startsWith("/admin/");
    if (admin)
      expect(request.headers()["x-admin-grant"]).toBe("feedback-admin-grant");
    else
      expect(request.headers().authorization).toBe(
        "Bearer local-workspace-ui-test",
      );
    if (path === "/me/feedback/conversation")
      return respond({
        items: [...state.messages].reverse().map((message) => ({
          ...message,
          threadId: "feedback-ui",
          attachments: [],
        })),
        total: state.messages.length,
        page: 0,
        size: 50,
        totalPages: state.messages.length ? 1 : 0,
        latestThreadId: state.messages.length ? "feedback-ui" : null,
        unreadCount: admin ? 0 : state.unread,
      });
    if (path.endsWith("/read")) {
      const sequence = request.postDataJSON().throughSequence;
      expect(sequence).toBe(
        Math.max(...state.messages.map((message) => message.sequence)),
      );
      state.unread = state.messages.filter(
        (message) =>
          message.senderRole === "admin" && message.sequence > sequence,
      ).length;
      return route.fulfill({ status: 204, headers });
    }
    if (request.method() === "POST") {
      const input = request.postDataJSON() as {
        body: string;
        clientRequestId: string;
      };
      expect(input.clientRequestId).toMatch(/^[0-9a-f-]{36}$/);
      state.attempts.push(input.clientRequestId);
      if (state.failNext) {
        state.failNext = false;
        return route.fulfill({
          status: 503,
          headers,
          json: {
            error: {
              code: "SERVICE_UNAVAILABLE",
              safeMessage: "网络暂时中断，请重试。",
            },
          },
        });
      }
      const message: FeedbackMessage = {
        id: `message-${state.messages.length + 1}`,
        sequence: state.messages.length + 1,
        senderRole: admin ? "admin" : "user",
        body: input.body,
        createdAt: "2026-11-14T10:01:00Z",
      };
      state.messages.push(message);
      if (admin) state.unread++;
      if (path === "/me/feedback")
        return respond(
          {
            thread: thread(),
            messages: [...state.messages],
            total: state.messages.length,
            page: 0,
            size: 50,
            totalPages: 1,
          },
          201,
        );
      return respond(message, 201);
    }
    if (path === "/me/feedback" || path === "/admin/feedback")
      return respond({
        items: state.messages.length ? [thread()] : [],
        total: state.messages.length ? 1 : 0,
        page: 0,
        size: 20,
        totalPages: state.messages.length ? 1 : 0,
        unreadCount: admin ? 0 : state.unread,
      });
    return respond({
      thread: thread(),
      messages: [...state.messages],
      total: state.messages.length,
      page: 0,
      size: 50,
      totalPages: 1,
    });
  });
  return state;
}

for (const size of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`反馈提交失败重试、官方回复和未读确认 ${size.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    const state = await fixture(page);
    await page.goto("/settings/data");
    await expect(
      page.getByRole("button", { name: "联系官方", exact: true }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("管理员微信", { exact: true })).toHaveCount(0);
    const card = page.getByRole("button", { name: "联系官方", exact: true });
    await expect(card).not.toContainText("反馈与回复");
    await expect(card.locator("button")).toHaveCount(0);
    await mkdir(".cache/feedback-ui", { recursive: true });
    await card.screenshot({
      path: `.cache/feedback-ui/card-${size.width}.png`,
    });
    await card.click();
    await expect(page).toHaveURL(/\/chats\/official-feedback$/);
    const text = "希望增加搜索功能。\n<img src=x onerror=alert(1)> 只是文字";
    const composer = page.getByLabel("反馈内容", { exact: true });
    await composer.fill(text);
    await page.getByRole("button", { name: "发送反馈", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText(
      "暂时无法连接官方服务，请检查网络后重试。",
    );
    await expect(page.getByLabel("反馈内容", { exact: true })).toHaveValue(
      text,
    );
    await page.getByRole("button", { name: "发送反馈", exact: true }).click();
    await expect(page.locator(".feedback-body").first()).toContainText(
      "只是文字",
    );
    expect(state.attempts[0]).toBe(state.attempts[1]);
    await expect(page.locator(".feedback-row.mine img")).toHaveCount(0);
    await page.goto("/admin.html#/feedback");
    await expect(
      page.getByRole("heading", { name: "用户反馈", exact: true }),
    ).toBeVisible();
    const inboxItem = page.locator(".feedback-inbox-item");
    const itemBounds = await inboxItem.boundingBox();
    expect(itemBounds!.height).toBeLessThanOrEqual(86);
    await page.screenshot({
      path: `.cache/feedback-ui/admin-inbox-${size.width}.png`,
      fullPage: true,
    });
    if (size.width < 761)
      await expect(
        page.getByLabel("反馈会话", { exact: true }),
      ).not.toBeVisible();
    await page.locator(".feedback-inbox-item").click();
    await expect(page).toHaveURL(/#\/feedback\?thread=feedback-ui$/);
    await expect(page.getByLabel("反馈消息记录")).toContainText(text);
    if (size.width < 761) {
      await expect(page.locator(".admin-mobile-header")).not.toBeVisible();
      await expect(page.getByLabel("后台移动导航")).not.toBeVisible();
      const bounds = await page
        .getByLabel("反馈会话", { exact: true })
        .boundingBox();
      expect(bounds!.x).toBe(0);
      expect(bounds!.y).toBe(0);
      expect(bounds!.height).toBe(size.height);
      const composerBounds = await page
        .locator(".feedback-chat-input")
        .boundingBox();
      expect(composerBounds!.y + composerBounds!.height).toBeLessThan(
        size.height,
      );
    }
    await page
      .getByLabel("回复用户", { exact: true })
      .fill("已收到，我们会继续改进搜索体验。");
    await page.getByRole("button", { name: "发送回复", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("回复已发送");
    await expect(page.getByLabel("回复用户", { exact: true })).toHaveValue("");
    await mkdir(".cache/feedback-ui", { recursive: true });
    await page.screenshot({
      path: `.cache/feedback-ui/admin-${size.width}.png`,
      fullPage: true,
    });
    if (size.width < 761) {
      await page.getByRole("button", { name: "返回反馈收件箱" }).click();
      await expect(page).toHaveURL(/#\/feedback$/);
      await expect(page.getByLabel("后台移动导航")).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "用户反馈", exact: true }),
      ).toBeVisible();
      await page.locator(".feedback-inbox-item").click();
      await expect(page.getByLabel("反馈消息记录")).toContainText(
        "已收到，我们会继续改进搜索体验。",
      );
      await page.locator(".feedback-chat-scroll").evaluate((element) => {
        for (const [type, x] of [
          ["pointerdown", 20],
          ["pointermove", 120],
          ["pointerup", 240],
        ] as const)
          element.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              pointerId: 7,
              pointerType: "touch",
              isPrimary: true,
              button: 0,
              clientX: x,
              clientY: 400,
            }),
          );
      });
      await expect(page).toHaveURL(/#\/feedback$/);
      await expect(
        page.getByLabel("反馈会话", { exact: true }),
      ).not.toBeVisible();
      await page
        .getByLabel("后台移动导航")
        .getByRole("link", { name: "反馈" })
        .click();
      await expect(page).toHaveURL(/#\/feedback$/);
      await expect(
        page.getByLabel("反馈会话", { exact: true }),
      ).not.toBeVisible();
    }
    await page.goto("/settings/data");
    await expect(
      page.getByLabel("1 条未读回复", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "联系官方", exact: true }).click();
    await expect(page.locator(".feedback-body").first()).toContainText(
      "只是文字",
    );
    await expect(
      page.locator(".feedback-row.official .feedback-body").last(),
    ).toContainText("已收到，我们会继续改进搜索体验。");
    await expect(page.getByLabel("1 条未读回复", { exact: true })).toHaveCount(
      0,
    );
    expect(state.unread).toBe(0);
    await page.screenshot({
      path: `.cache/feedback-ui/user-${size.width}.png`,
      fullPage: true,
    });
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
  });
}

test("反馈整卡支持 Enter 和 Space 键打开会话", async ({ page }) => {
  await fixture(page);
  await page.goto("/settings/data");
  const card = page.getByRole("button", { name: "联系官方", exact: true });
  await card.focus();
  await expect(card).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/chats\/official-feedback$/);
  await page.getByRole("button", { name: "返回设置", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/data$/);
  const cardAgain = page.getByRole("button", {
    name: "联系官方",
    exact: true,
  });
  await cardAgain.focus();
  await expect(cardAgain).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page).toHaveURL(/\/chats\/official-feedback$/);
});
