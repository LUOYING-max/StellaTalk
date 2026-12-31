import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const refreshToken = "R".repeat(43);
const initialAccessToken = "A".repeat(43);
const password = "persistent-e2e-account-password";
const administratorKey = "persistent-e2e-administrator-key";
const identity = {
  id: "persistent-e2e-administrator",
  username: "administrator",
  displayName: "设备管理员",
  role: "super_admin",
};

async function installNativeAndApiFixture(context: BrowserContext) {
  const state = {
    encryptedValue: undefined as string | undefined,
    writes: [] as string[],
    clears: 0,
    reads: 0,
    logins: 0,
    unlocks: 0,
    resumes: 0,
    logouts: 0,
    revoked: false,
    offlineResume: false,
    rejectNextOverview: false,
    accessToken: initialAccessToken,
    grantToken: "G".repeat(43),
  };
  await context.exposeBinding(
    "__adminNativeStore",
    async (
      _source,
      call: { plugin: string; method: string; options?: { value?: unknown } },
    ) => {
      if (call.plugin !== "AdminSessionStore")
        throw new Error("Unexpected native plugin");
      if (call.method === "read") {
        state.reads++;
        return { value: state.encryptedValue };
      }
      if (call.method === "write") {
        if (typeof call.options?.value !== "string")
          throw new Error("Expected a serialized device session");
        state.encryptedValue = call.options.value;
        state.writes.push(call.options.value);
        return {};
      }
      if (call.method === "clear") {
        state.clears++;
        state.encryptedValue = undefined;
        return {};
      }
      throw new Error("Unexpected native operation");
    },
  );
  await context.addInitScript(() => {
    Object.defineProperty(window, "androidBridge", {
      value: {},
      configurable: true,
      writable: true,
    });
    Object.defineProperty(window, "Capacitor", {
      configurable: true,
      writable: true,
      value: {
        PluginHeaders: [
          {
            name: "AdminSessionStore",
            methods: ["read", "write", "clear"].map((name) => ({
              name,
              rtype: "promise",
            })),
          },
        ],
        nativePromise(plugin: string, method: string, options: unknown) {
          const bridge = window as unknown as {
            __adminNativeStore(call: unknown): Promise<unknown>;
          };
          return bridge.__adminNativeStore({ plugin, method, options });
        },
      },
    });
  });

  const issue = () => ({
    accessToken: state.accessToken,
    grantToken: state.grantToken,
    refreshToken,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    administrator: identity,
  });
  await context.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    const fulfill = (data: unknown) =>
      route.fulfill({ headers, json: { data } });
    const reject = () =>
      route.fulfill({
        status: 401,
        headers,
        json: {
          error: { code: "UNAUTHORIZED", safeMessage: "需要重新校验。" },
        },
      });
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    if (path === "/auth/login") {
      state.logins++;
      await fulfill({ accessToken: initialAccessToken });
      return;
    }
    if (path === "/admin/unlock") {
      expect(request.postDataJSON()).toEqual({
        key: administratorKey,
        rememberDevice: true,
      });
      state.unlocks++;
      await fulfill(issue());
      return;
    }
    if (path === "/admin/resume") {
      state.resumes++;
      if (state.offlineResume) {
        await route.abort("internetdisconnected");
        return;
      }
      if (
        state.revoked ||
        request.postDataJSON().refreshToken !== refreshToken
      ) {
        await reject();
        return;
      }
      state.accessToken = "B".repeat(42) + (state.resumes % 10);
      state.grantToken = "H".repeat(42) + (state.resumes % 10);
      await fulfill(issue());
      return;
    }
    if (path === "/admin/device-session/logout") {
      expect(request.postDataJSON()).toEqual({ refreshToken });
      state.logouts++;
      state.revoked = true;
      await route.fulfill({ status: 204, headers });
      return;
    }
    if (
      state.revoked ||
      request.headers().authorization !== `Bearer ${state.accessToken}` ||
      request.headers()["x-admin-grant"] !== state.grantToken
    ) {
      await reject();
      return;
    }
    if (path === "/admin/overview") {
      if (state.rejectNextOverview) {
        state.rejectNextOverview = false;
        await reject();
        return;
      }
      await fulfill({
        generatedAt: new Date().toISOString(),
        timezone: "Asia/Shanghai",
        totalUsers: 3,
        newUsersToday: 1,
        activeUsersToday: 2,
        activeUsers7d: 3,
        activeUsers30d: 3,
        verifiedUsers: 3,
        pendingVerificationUsers: 0,
        activeSessions: 2,
        series: [],
        runtime: {
          status: "running",
          version: "fixture",
          startedAt: "2026-11-01T00:00:00Z",
          uptimeSeconds: 86_400,
        },
      });
      return;
    }
    if (path === "/admin/me") {
      await fulfill(identity);
      return;
    }
    await route.fulfill({
      status: 404,
      headers,
      json: { error: { code: "NOT_FOUND", safeMessage: "未配置测试接口。" } },
    });
  });
  return state;
}

async function assertNoWebSecrets(page: Page) {
  const webStorage = await page.evaluate(() =>
    JSON.stringify({
      local: { ...localStorage },
      session: { ...sessionStorage },
    }),
  );
  for (const secret of [refreshToken, password, administratorKey]) {
    expect(webStorage).not.toContain(secret);
    expect(page.url()).not.toContain(secret);
  }
}

test("独立 APK 原生加密凭据跨 WebView 重建恢复，内部授权续期且主动退出后不恢复", async ({
  context,
  page,
}, testInfo) => {
  const preview = process.env.ADMIN_STANDALONE_PREVIEW_URL;
  test.skip(!preview, "需要实际独立后台构建资产预览");
  const state = await installNativeAndApiFixture(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(preview!);
  await page.getByLabel("账号", { exact: true }).fill(identity.username);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByLabel("管理员密钥", { exact: true }).fill(administratorKey);
  await page.getByRole("button", { name: "登录后台", exact: true }).click();
  await expect(page.locator(".admin-dashboard")).toBeVisible();
  expect(state.logins).toBe(1);
  expect(state.unlocks).toBe(1);
  expect(state.writes).toHaveLength(1);
  expect(state.encryptedValue).toContain(refreshToken);
  for (const written of state.writes) {
    expect(written).not.toContain(password);
    expect(written).not.toContain(administratorKey);
  }
  await assertNoWebSecrets(page);

  // Replacing the page clears its sessionStorage and JS memory, like a recreated WebView.
  await page.close();
  const reopened = await context.newPage();
  await reopened.setViewportSize({ width: 390, height: 844 });
  const stored = JSON.parse(state.encryptedValue!);
  stored.expiresAt = "2000-01-01T00:00:00Z";
  state.encryptedValue = JSON.stringify(stored);
  await reopened.goto(preview!);
  await expect(reopened.locator(".admin-dashboard")).toBeVisible();
  expect(state.logins).toBe(1);
  expect(state.unlocks).toBe(1);
  expect(state.resumes).toBe(1);
  expect(JSON.parse(state.encryptedValue!).accessToken).toBe(state.accessToken);
  await expect(reopened.getByLabel("密码", { exact: true })).toHaveCount(0);
  await assertNoWebSecrets(reopened);

  state.rejectNextOverview = true;
  await reopened.getByRole("button", { name: "刷新概览", exact: true }).click();
  await expect.poll(() => state.resumes).toBe(2);
  await expect(reopened.locator(".admin-dashboard")).toBeVisible();
  await expect(reopened.locator(".admin-dashboard")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(reopened.getByRole("alert")).toHaveCount(0);
  expect(state.logins).toBe(1);
  await reopened.screenshot({
    path: testInfo.outputPath("persistent-admin-reopened-390.png"),
    fullPage: true,
  });
  await reopened
    .getByRole("button", { name: "退出后台", exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await expect(reopened.getByLabel("密码", { exact: true })).toBeVisible();
  expect(state.logouts).toBe(1);
  expect(state.encryptedValue).toBeUndefined();
  const resumptions = state.resumes;
  await reopened.reload();
  await expect(reopened.getByLabel("密码", { exact: true })).toBeVisible();
  expect(state.resumes).toBe(resumptions);
  await assertNoWebSecrets(reopened);
});

test("独立 APK 断网重开保留设备凭据，网络恢复后重新连接即可进入后台", async ({
  context,
  page,
}) => {
  const preview = process.env.ADMIN_STANDALONE_PREVIEW_URL;
  test.skip(!preview, "需要实际独立后台构建资产预览");
  const state = await installNativeAndApiFixture(context);
  const saved = JSON.stringify({
    accessToken: initialAccessToken,
    refreshToken,
    grantToken: state.grantToken,
    expiresAt: "2000-01-01T00:00:00Z",
    ownsAuthSession: true,
  });
  state.encryptedValue = saved;
  state.offlineResume = true;
  await page.goto(preview!);
  await expect(
    page.getByRole("button", { name: "重新连接", exact: true }),
  ).toBeVisible();
  expect(state.encryptedValue).toBe(saved);
  expect(state.clears).toBe(0);
  state.offlineResume = false;
  await page.getByRole("button", { name: "重新连接", exact: true }).click();
  await expect(page.locator(".admin-dashboard")).toBeVisible();
  expect(state.logins).toBe(0);
  expect(state.unlocks).toBe(0);
  expect(state.resumes).toBe(2);
  await assertNoWebSecrets(page);
});
