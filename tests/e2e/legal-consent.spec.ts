import { mkdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

const consentLabel = "我已阅读并同意用户协议和隐私政策";
const receiptKey = "stellatalk:legal-consent:v1:workspace-ui-test";

async function noHorizontalOverflow(page: Page) {
  const bounds = await page.evaluate(() => ({
    viewport: innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect(bounds.document).toBeLessThanOrEqual(bounds.viewport + 1);
  expect(bounds.body).toBeLessThanOrEqual(bounds.viewport + 1);
}

async function consentReceipts(page: Page) {
  return page.evaluate(() =>
    Object.keys(localStorage).filter((key) =>
      key.startsWith("stellatalk:legal-consent:v1:"),
    ),
  );
}

test("登录和注册必须主动同意，阅读全文保留非敏感草稿但不替用户勾选", async ({
  page,
}) => {
  const requests: string[] = [];
  await page.route("**/api/v1/auth/**", async (route) => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "*",
          "access-control-allow-methods": "*",
        },
      });
      return;
    }
    requests.push(new URL(route.request().url()).pathname);
    await route.fulfill({
      status: 202,
      headers: { "access-control-allow-origin": "*" },
      json: { data: { message: "验证邮件已发送" } },
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "樱绊永远都在" })).toBeVisible();
  await page.getByLabel("用户名或邮箱").fill("reader@example.test");
  await page.locator('input[name="password"]').fill("test-password-123");
  await expect(
    page.getByRole("checkbox", { name: consentLabel }),
  ).not.toBeChecked();
  await page.locator(".auth-submit").click();
  await expect(page.getByRole("alert")).toContainText("请先阅读并同意");
  expect(requests).toEqual([]);

  await page.getByRole("checkbox", { name: consentLabel }).check();
  await page.getByRole("link", { name: "《用户协议》", exact: true }).click();
  await expect(page).toHaveURL(/\/legal\/terms\?from=login$/);
  await expect(page.locator(".legal-document-page h1")).toContainText(
    "用户协议",
  );
  expect(await consentReceipts(page)).toEqual([]);
  await page.getByRole("link", { name: "返回登录", exact: true }).click();
  await expect(page.getByLabel("用户名或邮箱")).toHaveValue(
    "reader@example.test",
  );
  await expect(page.locator('input[name="password"]')).toHaveValue("");
  await expect(
    page.getByRole("checkbox", { name: consentLabel }),
  ).not.toBeChecked();

  await page.getByRole("button", { name: "新用户注册", exact: true }).click();
  await page.getByLabel("用户名", { exact: true }).fill("阅读测试者");
  await page.getByLabel("邮箱", { exact: true }).fill("reader@example.test");
  await page.locator('input[name="new-password"]').fill("test-password-123");
  await page.getByLabel("确认密码", { exact: true }).fill("test-password-123");
  await page.locator(".auth-submit").click();
  await expect(page.getByRole("alert")).toContainText("请先阅读并同意");
  expect(requests).toEqual([]);

  await page.getByRole("link", { name: "《隐私政策》", exact: true }).click();
  await expect(page.locator(".legal-document-page h1")).toContainText(
    "隐私政策",
  );
  await page.getByRole("link", { name: "返回登录", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "创建你的账号" }),
  ).toBeVisible();
  await expect(page.getByLabel("用户名", { exact: true })).toHaveValue(
    "阅读测试者",
  );
  await expect(page.getByLabel("邮箱", { exact: true })).toHaveValue(
    "reader@example.test",
  );
  await expect(page.locator('input[name="new-password"]')).toHaveValue("");
  await expect(page.getByLabel("确认密码", { exact: true })).toHaveValue("");
  await expect(
    page.getByRole("checkbox", { name: consentLabel }),
  ).not.toBeChecked();
  expect(await consentReceipts(page)).toEqual([]);

  await page.locator('input[name="new-password"]').fill("test-password-123");
  await page.getByLabel("确认密码", { exact: true }).fill("test-password-123");
  await page.getByRole("checkbox", { name: consentLabel }).check();
  await page.locator(".auth-submit").click();
  await expect(page.getByRole("heading", { name: "验证邮箱" })).toBeVisible();
  expect(requests).toEqual(["/api/v1/auth/register"]);
  expect(await consentReceipts(page)).toEqual([]);
  await noHorizontalOverflow(page);
});

test("已有登录令牌但无收据时先确认，阅读后仍需明确勾选才能进入工作区", async ({
  page,
}) => {
  await mockWorkspaceAccount(page, { legalConsent: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/data");
  await expect(page).toHaveURL(/\/legal\/consent$/);
  await expect(
    page.getByRole("heading", { name: "使用前，请阅读协议" }),
  ).toBeVisible();
  await expect(page.locator(".app-shell")).toHaveCount(0);
  await expect(
    page.getByRole("checkbox", { name: consentLabel }),
  ).not.toBeChecked();
  await expect(page.getByRole("button", { name: "同意并继续" })).toBeDisabled();
  expect(
    await page.evaluate((key) => localStorage.getItem(key), receiptKey),
  ).toBeNull();
  await mkdir("artifacts/legal", { recursive: true });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await noHorizontalOverflow(page);
    await page
      .getByRole("checkbox", { name: consentLabel })
      .scrollIntoViewIfNeeded();
    await page
      .getByRole("checkbox", { name: consentLabel })
      .click({ trial: true });
    await page.screenshot({ path: `artifacts/legal/consent-${width}.png` });
  }

  await page.getByRole("checkbox", { name: consentLabel }).check();
  await page.getByRole("link", { name: /用户协议.*查看完整服务规则/ }).click();
  await expect(page).toHaveURL(/\/legal\/terms\?from=consent$/);
  await page.getByRole("link", { name: "返回协议确认", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: consentLabel }),
  ).not.toBeChecked();
  await expect(page.getByRole("button", { name: "同意并继续" })).toBeDisabled();
  expect(await consentReceipts(page)).toEqual([]);

  await page.getByRole("checkbox", { name: consentLabel }).check();
  await page.getByRole("button", { name: "同意并继续" }).click();
  await expect(page).toHaveURL(/\/chats$/);
  await expect(page.locator(".app-shell")).toBeVisible();
  const receipt = await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, receiptKey);
  expect(receipt).toMatchObject({
    accountId: "workspace-ui-test",
    version: "2026-12-31.oss1",
  });
  expect(Number.isNaN(Date.parse(receipt.acceptedAt))).toBe(false);
  await page.reload();
  await expect(page).toHaveURL(/\/chats$/);
  await expect(page.locator(".app-shell")).toBeVisible();
});

test("上一版协议收据不能进入工作区，重新明确同意后可恢复使用", async ({
  page,
}) => {
  await mockWorkspaceAccount(page, { legalConsent: false });
  await page.addInitScript((key) => {
    if (!localStorage.getItem(key))
      localStorage.setItem(
        key,
        JSON.stringify({
          accountId: "workspace-ui-test",
          version: "2026-11-12.1",
          acceptedAt: "2026-11-12T08:00:00.000Z",
        }),
      );
  }, receiptKey);
  await page.goto("/settings/data");
  await expect(page).toHaveURL(/\/legal\/consent$/);
  await expect(page.locator(".app-shell")).toHaveCount(0);
  await expect(
    page.getByRole("checkbox", { name: consentLabel }),
  ).not.toBeChecked();
  await expect(page.getByRole("button", { name: "同意并继续" })).toBeDisabled();
  expect(
    await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)!),
      receiptKey,
    ),
  ).toMatchObject({ version: "2026-11-12.1" });

  await page.getByRole("checkbox", { name: consentLabel }).check();
  await page.getByRole("button", { name: "同意并继续" }).click();
  await expect(page).toHaveURL(/\/chats$/);
  expect(
    await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)!),
      receiptKey,
    ),
  ).toMatchObject({
    accountId: "workspace-ui-test",
    version: "2026-12-31.oss1",
  });
  await page.reload();
  await expect(page).toHaveURL(/\/chats$/);
  await expect(page.locator(".app-shell")).toBeVisible();
});

test("登录成功后只为本次实际登录账号保存明确同意的收据", async ({ page }) => {
  const user = {
    id: "login-legal-user",
    username: "legal-reader",
    displayName: "阅读测试者",
    email: "reader@example.test",
    emailVerified: true,
    avatar: null,
    bio: "",
    locale: "zh-CN",
    timeZone: "Asia/Shanghai",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
  await page.route("**/api/v1/**", async (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/login") {
      await route.fulfill({
        headers,
        json: {
          data: {
            user,
            accessToken: "local-legal-login-test",
            tokenType: "Bearer",
            expiresAt: "2026-11-13T00:00:00Z",
          },
        },
      });
    } else if (path === "/api/v1/me")
      await route.fulfill({ headers, json: { data: user } });
    else if (path === "/api/v1/me/vault")
      await route.fulfill({ headers, json: { data: [] } });
    else await route.fulfill({ status: 404, headers, json: {} });
  });
  await page.goto("/login");
  await page.getByLabel("用户名或邮箱").fill(user.username);
  await page.locator('input[name="password"]').fill("test-password-123");
  await page.getByRole("checkbox", { name: consentLabel }).check();
  await page.locator(".auth-submit").click();
  await expect(page).toHaveURL(/\/chats$/);
  await expect(page.locator(".app-shell")).toBeVisible();
  expect(await consentReceipts(page)).toEqual([
    "stellatalk:legal-consent:v1:login-legal-user",
  ]);
  expect(
    await page.evaluate(() =>
      JSON.parse(
        localStorage.getItem("stellatalk:legal-consent:v1:login-legal-user")!,
      ),
    ),
  ).toMatchObject({ accountId: user.id, version: "2026-12-31.oss1" });
});

test("暂不同意会退出本地登录且不产生同意收据", async ({ page }) => {
  await mockWorkspaceAccount(page, { legalConsent: false });
  await page.route("**/api/v1/auth/logout", async (route) => {
    await route.fulfill({
      status: 204,
      headers: { "access-control-allow-origin": "*" },
    });
  });
  await page.goto("/chats");
  await expect(
    page.getByRole("heading", { name: "使用前，请阅读协议" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "暂不同意，退出登录" }).click();
  await expect(page.getByRole("heading", { name: "樱绊永远都在" })).toBeVisible();
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem("stellatalk:auth:session:v1"),
    ),
  ).toBeNull();
  expect(await consentReceipts(page)).toEqual([]);
  await expect(
    page.getByRole("checkbox", { name: consentLabel }),
  ).not.toBeChecked();
});

test("协议全文公开可读，手机目录与安全返回正常且无横向溢出", async ({
  page,
}) => {
  await mkdir("artifacts/legal", { recursive: true });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const kind of ["terms", "privacy"]) {
      await page.goto(`/legal/${kind}?from=https://example.test`);
      await expect(page.locator(".legal-document-page h1")).toContainText(
        kind === "terms" ? "用户协议" : "隐私政策",
      );
      await expect(
        page.getByRole("link", { name: "返回登录", exact: true }),
      ).toHaveAttribute("href", "/login");
      await expect(page.locator(".legal-section").first()).toHaveCSS(
        "font-size",
        "16px",
      );
      expect(
        await page.locator(".legal-section").count(),
      ).toBeGreaterThanOrEqual(5);
      await expect(page.locator(".app-shell")).toHaveCount(0);
      await noHorizontalOverflow(page);
      await page.screenshot({ path: `artifacts/legal/${kind}-${width}.png` });

      await page.locator(".legal-toc a").last().click();
      await expect
        .poll(() =>
          page
            .locator(".legal-document-page")
            .evaluate((element) => element.scrollTop),
        )
        .toBeGreaterThan(0);
      await expect(
        page.locator(".legal-section").last().getByRole("heading"),
      ).toBeInViewport();
      await noHorizontalOverflow(page);
      await page.screenshot({
        path: `artifacts/legal/${kind}-${width}-end.png`,
      });
      expect(await consentReceipts(page)).toEqual([]);
    }
  }
});
