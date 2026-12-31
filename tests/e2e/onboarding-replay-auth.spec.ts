import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { ONBOARDING_VERSION } from "../../src/core/onboarding";
import { LEGAL_VERSION } from "../../src/core/legal/consent";

const sessionKey = "stellatalk:auth:session:v1";
const guidePrefix = "stellatalk:onboarding:v1:";
const consentPrefix = "stellatalk:legal-consent:v1:";
const consentLabel = "我已阅读并同意用户协议和隐私政策";
const originalFinishedAt = "2026-11-13T10:00:00.000Z";
const accounts = ["replay-account-a", "replay-account-b"];

/** Auth starts anonymous unless explicitly exercising a restored/expired token. */
async function mockReplayAuthentication(
  page: Page,
  options: { initialSession?: "expired" | "restored"; consent?: boolean } = {},
) {
  const state = {
    logins: [] as string[],
    expiredChecks: 0,
    restores: 0,
    logouts: 0,
  };
  const user = (id: string) => ({
    id,
    username: id,
    displayName: id === accounts[0] ? "回归账号甲" : "回归账号乙",
    email: `${id}@example.test`,
    emailVerified: true,
    avatar: null,
    bio: "",
    locale: "zh-CN",
    timeZone: "Asia/Shanghai",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-11-14T10:00:00Z",
  });
  const tokens = new Map<string, string>();
  if (options.initialSession === "restored")
    tokens.set("replay-restored-session", accounts[0]!);
  await page.addInitScript(
    ({
      accounts,
      guidePrefix,
      consentPrefix,
      sessionKey,
      guideVersion,
      legalVersion,
      originalFinishedAt,
      initialSession,
      consent,
    }) => {
      // Seed history only once; reload must retain the receipt actually written by the app.
      if (sessionStorage.getItem("replay-auth:fixture-initialized")) return;
      sessionStorage.setItem("replay-auth:fixture-initialized", "1");
      localStorage.setItem(
        "replay-auth:business-marker",
        "retain-existing-data",
      );
      for (const id of accounts) {
        localStorage.setItem(
          guidePrefix + id,
          JSON.stringify({
            accountId: id,
            version: guideVersion,
            status: "completed",
            finishedAt: originalFinishedAt,
          }),
        );
        if (consent)
          localStorage.setItem(
            consentPrefix + id,
            JSON.stringify({
              accountId: id,
              version: legalVersion,
              acceptedAt: originalFinishedAt,
            }),
          );
      }
      if (initialSession)
        sessionStorage.setItem(
          sessionKey,
          initialSession === "expired"
            ? "replay-expired-session"
            : "replay-restored-session",
        );
    },
    {
      accounts,
      guidePrefix,
      consentPrefix,
      sessionKey,
      guideVersion: ONBOARDING_VERSION,
      legalVersion: LEGAL_VERSION,
      originalFinishedAt,
      initialSession: options.initialSession,
      consent: options.consent !== false,
    },
  );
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
    if (path === "/auth/login" && request.method() === "POST") {
      const input = request.postDataJSON() as { identifier: string };
      expect(accounts).toContain(input.identifier);
      state.logins.push(input.identifier);
      const token = `replay-issued-session-${state.logins.length}`;
      tokens.set(token, input.identifier);
      return respond({
        accessToken: token,
        tokenType: "Bearer",
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        user: user(input.identifier),
      });
    }
    const token = (request.headers().authorization ?? "").replace(
      /^Bearer /,
      "",
    );
    const id = tokens.get(token);
    if (path === "/me") {
      if (!id) {
        if (token === "replay-expired-session") state.expiredChecks++;
        return route.fulfill({
          status: 401,
          headers,
          json: {
            error: {
              code: "SESSION_EXPIRED",
              safeMessage: "登录状态已过期，请重新登录。",
            },
          },
        });
      }
      if (token === "replay-restored-session") state.restores++;
      return respond(user(id));
    }
    if (path === "/auth/logout") {
      state.logouts++;
      tokens.delete(token);
      return route.fulfill({ status: 204, headers });
    }
    if (!id)
      return route.fulfill({
        status: 401,
        headers,
        json: { error: { code: "SESSION_EXPIRED", safeMessage: "请先登录。" } },
      });
    if (path === "/me/vault") return respond([]);
    if (path.startsWith("/me/vault/") && request.method() === "PUT") {
      const body = request.postDataJSON();
      const parts = path.split("/");
      return respond({
        kind: parts[3],
        id: decodeURIComponent(parts[4]!),
        version: body.version + 1,
        deleted: false,
        data: body.data,
        updatedAt: new Date().toISOString(),
      });
    }
    if (path === "/me/activity") return route.fulfill({ status: 204, headers });
    if (path === "/announcements" || path === "/me/feedback")
      return respond({
        items: [],
        total: 0,
        page: 0,
        size: 20,
        totalPages: 0,
        unreadCount: 0,
      });
    return route.fulfill({
      status: 404,
      headers,
      json: {
        error: { code: "NOT_FOUND", safeMessage: "测试中未使用此接口。" },
      },
    });
  });
  return state;
}

async function login(page: Page, account = accounts[0]!) {
  await expect(
    page.getByRole("heading", { name: "樱绊永远都在", exact: true }),
  ).toBeVisible();
  await page.getByLabel("用户名或邮箱", { exact: true }).fill(account);
  await page
    .locator('input[name="password"]')
    .fill("synthetic-replay-test-password");
  await page.getByRole("checkbox", { name: consentLabel, exact: true }).check();
  const arrived = page.waitForURL((url) => url.pathname === "/chats");
  await page.locator("button.auth-login-submit").click();
  await arrived;
  await expect(page.locator(".app-shell")).toBeVisible();
}

async function attachCheckpoint(
  page: Page,
  testInfo: TestInfo,
  checkpoint: string,
) {
  await testInfo.attach(checkpoint, {
    contentType: "application/json",
    body: JSON.stringify(
      await page.evaluate(
        ({ sessionKey, guidePrefix, accounts }) => ({
          url: location.href,
          hasIssuedSession:
            sessionStorage
              .getItem(sessionKey)
              ?.startsWith("replay-issued-session-") ?? false,
          guideVisible: !!document.querySelector(".onboarding-guide"),
          receipts: accounts.map((id) =>
            JSON.parse(localStorage.getItem(guidePrefix + id) ?? "null"),
          ),
          businessMarker: localStorage.getItem("replay-auth:business-marker"),
        }),
        { sessionKey, guidePrefix, accounts },
      ),
      null,
      2,
    ),
  });
}

async function completeGuide(page: Page) {
  const guide = page.getByRole("dialog", { name: "新手引导", exact: true });
  await expect(guide).toBeVisible();
  for (let step = 0; step < 4; step++)
    await guide.getByRole("button", { name: "下一步", exact: true }).click();
  await guide.getByRole("button", { name: "开始使用", exact: true }).click();
  await expect(guide).toHaveCount(0);
}

test("匿名打开重放链接时登录重定向保留onboarding参数", async ({
  page,
}, testInfo) => {
  await mockReplayAuthentication(page);
  await page.goto("/chats?onboarding=1");
  await expect(
    page.getByRole("heading", { name: "樱绊永远都在", exact: true }),
  ).toBeVisible();
  await attachCheckpoint(page, testInfo, "anonymous-redirect");
  expect(new URL(page.url()).pathname).toBe("/login");
  expect(new URL(page.url()).searchParams.get("onboarding")).toBe("1");
  expect(
    await page.evaluate((key) => sessionStorage.getItem(key), sessionKey),
  ).toBeNull();
  await expect(page.locator(".onboarding-guide")).toHaveCount(0);
});

test("匿名链接真实表单登录后重放已看引导，完成刷新不重弹", async ({
  page,
}, testInfo) => {
  const state = await mockReplayAuthentication(page);
  await page.goto("/chats?onboarding=1");
  await attachCheckpoint(page, testInfo, "before-form-login");
  await login(page);
  expect(state.logins).toEqual([accounts[0]]);
  await attachCheckpoint(page, testInfo, "after-form-login");
  const guide = page.getByRole("dialog", { name: "新手引导", exact: true });
  await expect(guide).toBeVisible();
  await completeGuide(page);
  expect(new URL(page.url()).searchParams.has("onboarding")).toBe(false);
  await expect
    .poll(() =>
      page.evaluate(
        (key) => JSON.parse(localStorage.getItem(key) ?? "null"),
        guidePrefix + accounts[0],
      ),
    )
    .toMatchObject({
      accountId: accounts[0],
      version: ONBOARDING_VERSION,
      status: "completed",
    });
  expect(
    await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)!).finishedAt,
      guidePrefix + accounts[0],
    ),
  ).not.toBe(originalFinishedAt);
  await page.reload();
  await expect(page.locator(".app-shell")).toBeVisible();
  await expect(guide).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      localStorage.getItem("replay-auth:business-marker"),
    ),
  ).toBe("retain-existing-data");
});

test("过期令牌重定向后真实登录仍重放，其他账号收据保持原样", async ({
  page,
}, testInfo) => {
  const state = await mockReplayAuthentication(page, {
    initialSession: "expired",
  });
  await page.goto("/chats?onboarding=1");
  await expect(
    page.getByRole("heading", { name: "樱绊永远都在", exact: true }),
  ).toBeVisible();
  expect(state.expiredChecks).toBe(1);
  await login(page);
  await attachCheckpoint(page, testInfo, "expired-token-new-login");
  await expect(
    page.getByRole("dialog", { name: "新手引导", exact: true }),
  ).toBeVisible();
  await completeGuide(page);
  const other = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)!),
    guidePrefix + accounts[1],
  );
  expect(other).toEqual({
    accountId: accounts[1],
    version: ONBOARDING_VERSION,
    status: "completed",
    finishedAt: originalFinishedAt,
  });
  await page.goto("/settings/data");
  await page.locator(".logout-panel > summary").click();
  await page.getByRole("button", { name: "退出当前账号", exact: true }).click();
  await page
    .getByRole("dialog", { name: "退出登录", exact: true })
    .getByRole("button", { name: "退出登录", exact: true })
    .click();
  await login(page, accounts[1]);
  expect(state.logouts).toBe(1);
  expect(state.logins).toEqual(accounts);
  await expect(page.locator(".onboarding-guide")).toHaveCount(0);
  expect(
    await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)!),
      guidePrefix + accounts[1],
    ),
  ).toEqual(other);
});

test("恢复登录无协议收据时保留重放标记，阅读全文确认后才打开", async ({
  page,
}, testInfo) => {
  const state = await mockReplayAuthentication(page, {
    initialSession: "restored",
    consent: false,
  });
  await page.goto("/chats?onboarding=1");
  await expect(
    page.getByRole("heading", { name: "使用前，请阅读协议", exact: true }),
  ).toBeVisible();
  expect(state.restores).toBe(1);
  await attachCheckpoint(page, testInfo, "before-legal-consent");
  expect(new URL(page.url()).searchParams.get("onboarding")).toBe("1");
  await expect(page.locator(".onboarding-guide")).toHaveCount(0);
  await page.getByRole("link", { name: /用户协议.*查看完整服务规则/ }).click();
  await expect(
    page.getByRole("heading", { name: "用户协议", exact: true }),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.get("onboarding")).toBe("1");
  await page.getByRole("link", { name: "返回协议确认", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: consentLabel, exact: true }),
  ).not.toBeChecked();
  expect(new URL(page.url()).searchParams.get("onboarding")).toBe("1");
  await page.getByRole("checkbox", { name: consentLabel, exact: true }).check();
  await page.getByRole("button", { name: "同意并继续", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "新手引导", exact: true }),
  ).toBeVisible();
  await completeGuide(page);
  await page.reload();
  await expect(page.locator(".app-shell")).toBeVisible();
  await expect(page.locator(".onboarding-guide")).toHaveCount(0);
});

test("匿名登录前阅读全文往返不丢重放意图且不会替用户勾选协议", async ({
  page,
}, testInfo) => {
  const state = await mockReplayAuthentication(page);
  await page.goto("/chats?onboarding=1");
  await expect(
    page.getByRole("heading", { name: "樱绊永远都在", exact: true }),
  ).toBeVisible();
  await page.getByLabel("用户名或邮箱", { exact: true }).fill(accounts[0]!);
  await page
    .locator('input[name="password"]')
    .fill("synthetic-replay-test-password");
  await page.getByRole("link", { name: "《用户协议》", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "用户协议", exact: true }),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.get("onboarding")).toBe("1");
  await expect(page.locator(".onboarding-guide")).toHaveCount(0);
  await page.getByRole("link", { name: "返回登录", exact: true }).click();
  expect(new URL(page.url()).searchParams.get("onboarding")).toBe("1");
  await expect(page.getByLabel("用户名或邮箱", { exact: true })).toHaveValue(
    accounts[0]!,
  );
  await expect(page.locator('input[name="password"]')).toHaveValue("");
  await expect(
    page.getByRole("checkbox", { name: consentLabel, exact: true }),
  ).not.toBeChecked();
  await login(page);
  expect(state.logins).toEqual([accounts[0]]);
  await attachCheckpoint(page, testInfo, "after-login-legal-roundtrip");
  const guide = page.getByRole("dialog", { name: "新手引导", exact: true });
  await expect(guide).toBeVisible();
  await guide.getByRole("button", { name: "跳过引导", exact: true }).click();
  await page.reload();
  await expect(page.locator(".app-shell")).toBeVisible();
  await expect(guide).toHaveCount(0);
});
