import { expect, test, type Locator, type Page } from "@playwright/test";

const adminToken = "admin-ui-test-session-0000000000000000000000000001";
const ordinaryToken = "ordinary-ui-session-0000000000000000000000000001";
const grantToken = "admin-ui-unlock-grant-0000000000000000000000000001";
const unlockKey = "local-admin-ui-unlock-key";
const adminStorageKey = "stellatalk:admin:session:v1";
const workspaceStorageKey = "stellatalk:auth:session:v1";
const workspaceToken = "independent-workspace-session";
const issuedAccessKey = "issued-ui-test-administrator-key-0000000000000001";
type MockRole = "user" | "admin" | "super_admin";

interface MockState {
  overviewDays: number[];
  userQueries: Record<string, string>[];
  logouts: string[];
  locks: string[];
  overviewFailures: number;
  expireGrant: boolean;
  grants: string[];
  revocations: string[];
  roles: Record<string, MockRole>;
}

async function mockAdminApi(
  page: Page,
  options: {
    signedIn?: boolean;
    borrowed?: boolean;
    overviewFailures?: number;
    role?: "admin" | "super_admin";
    delegationFixture?: boolean;
  } = {},
) {
  const state: MockState = {
    overviewDays: [],
    userQueries: [],
    logouts: [],
    locks: [],
    overviewFailures: options.overviewFailures ?? 0,
    expireGrant: false,
    grants: [],
    revocations: [],
    roles: {
      "user-alice": "user",
      "user-next-page": "user",
      "user-pending": "user",
      "user-operator": "admin",
      "admin-user": "super_admin",
    },
  };
  await page.addInitScript(
    ({
      adminKey,
      token,
      grant,
      signedIn,
      borrowed,
      workspaceKey,
      workspaceValue,
    }) => {
      if (sessionStorage.getItem("admin-e2e:seeded:v1")) return;
      sessionStorage.setItem("admin-e2e:seeded:v1", "true");
      sessionStorage.setItem(workspaceKey, workspaceValue);
      localStorage.setItem(
        "stellatalk:legal-consent:v1:admin-user",
        JSON.stringify({
          accountId: "admin-user",
          version: "2026-12-31.oss1",
          acceptedAt: new Date().toISOString(),
        }),
      );
      // These account/admin flows start after onboarding, as in workspace-account.ts.
      localStorage.setItem(
        "stellatalk:onboarding:v1:admin-user",
        JSON.stringify({
          accountId: "admin-user",
          version: "2026-11-14.3",
          status: "completed",
          finishedAt: new Date().toISOString(),
        }),
      );
      if (signedIn)
        sessionStorage.setItem(
          adminKey,
          JSON.stringify({
            accessToken: borrowed ? workspaceValue : token,
            grantToken: grant,
            expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
            ownsAuthSession: !borrowed,
          }),
        );
    },
    {
      adminKey: adminStorageKey,
      token: adminToken,
      grant: grantToken,
      signedIn: !!options.signedIn,
      borrowed: !!options.borrowed,
      workspaceKey: workspaceStorageKey,
      workspaceValue: workspaceToken,
    },
  );
  await page.route("**/api/v1/**", async (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const authorization = request.headers().authorization || "";
    const grant = request.headers()["x-admin-grant"] || "";
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    if (path === "/auth/login") {
      const input = request.postDataJSON() as { identifier: string };
      const ordinary = input.identifier === "ordinary";
      await route.fulfill({
        headers,
        json: {
          data: {
            accessToken: ordinary ? ordinaryToken : adminToken,
            tokenType: "Bearer",
            expiresAt: "2027-01-01T00:00:00Z",
            user: {
              id: ordinary ? "ordinary-user" : "admin-user",
              username: ordinary ? "ordinary" : "administrator",
              displayName: ordinary ? "普通用户" : "后台管理员",
              email: "admin@example.test",
              emailVerified: true,
              avatar: null,
              bio: "",
              locale: "zh-CN",
              timeZone: "Asia/Shanghai",
              createdAt: "2026-01-01T00:00:00Z",
              updatedAt: "2026-11-11T03:00:00Z",
            },
          },
        },
      });
      return;
    }
    if (path === "/auth/logout") {
      state.logouts.push(authorization);
      await route.fulfill({ status: 204, headers });
      return;
    }
    if (path === "/me") {
      await route.fulfill({
        headers,
        json: {
          data: {
            id: "admin-user",
            username: "administrator",
            displayName: "后台管理员",
            email: "admin@example.test",
            emailVerified: true,
            avatar: null,
            bio: "",
            locale: "zh-CN",
            timeZone: "Asia/Shanghai",
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-11-11T03:00:00Z",
          },
        },
      });
      return;
    }
    if (path === "/me/vault" && request.method() === "GET") {
      await route.fulfill({ headers, json: { data: [] } });
      return;
    }
    if (path === "/me/activity" && request.method() === "POST") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    if (path.startsWith("/admin/")) {
      if (
        ![adminToken, workspaceToken].some(
          (token) => authorization === `Bearer ${token}`,
        )
      ) {
        await route.fulfill({
          status: authorization ? 403 : 401,
          headers,
          json: {
            error: {
              code: authorization ? "FORBIDDEN" : "SESSION_EXPIRED",
              safeMessage: authorization
                ? "该账号没有超级管理员权限。"
                : "请登录后继续。",
            },
          },
        });
        return;
      }
      if (path === "/admin/unlock") {
        const body = request.postDataJSON() as { key?: string };
        if (body.key !== unlockKey) {
          await route.fulfill({
            status: 403,
            headers,
            json: {
              error: {
                code: "ADMIN_UNLOCK_DENIED",
                safeMessage: "管理员密钥无效。",
              },
            },
          });
          return;
        }
        state.expireGrant = false;
        await route.fulfill({
          headers,
          json: {
            data: {
              grantToken,
              expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
              administrator: {
                id: "admin-user",
                username: "administrator",
                displayName: "后台管理员",
                role: options.role || "super_admin",
              },
            },
          },
        });
        return;
      }
      if (grant !== grantToken || state.expireGrant) {
        await route.fulfill({
          status: 403,
          headers,
          json: {
            error: {
              code: "ADMIN_GRANT_EXPIRED",
              safeMessage: "后台授权已过期，请重新输入管理员密钥。",
            },
          },
        });
        return;
      }
      if (path === "/admin/lock") {
        state.locks.push(authorization);
        await route.fulfill({ status: 204, headers });
        return;
      }
      if (path === "/admin/me") {
        await route.fulfill({
          headers,
          json: {
            data: {
              id: "admin-user",
              username: "administrator",
              displayName: "后台管理员",
              role: options.role || "super_admin",
            },
          },
        });
        return;
      }
      if (path === "/admin/overview") {
        const days = Number(url.searchParams.get("days") || 7);
        state.overviewDays.push(days);
        if (state.overviewFailures > 0) {
          state.overviewFailures--;
          await route.fulfill({
            status: 503,
            headers,
            json: {
              error: {
                code: "SERVICE_UNAVAILABLE",
                safeMessage: "统计服务暂时不可用，请重试。",
              },
            },
          });
          return;
        }
        const series = Array.from({ length: days }, (_, index) => ({
          date: new Date(Date.UTC(2026, 10, 12 - days + index))
            .toISOString()
            .slice(0, 10),
          registered: 12 + index,
          active: 360 + index * 7,
        }));
        await route.fulfill({
          headers,
          json: {
            data: {
              generatedAt: "2026-11-11T03:30:00Z",
              timezone: "Asia/Shanghai",
              totalUsers: 12480,
              newUsersToday: 126,
              activeUsersToday: 842,
              activeUsers7d: 3260,
              activeUsers30d: 7860,
              verifiedUsers: 12100,
              pendingVerificationUsers: 380,
              activeSessions: 980,
              series,
              runtime: {
                status: "running",
                version: "0.1.0-test",
                startedAt: "2026-11-10T00:00:00Z",
                uptimeSeconds: 99000,
              },
            },
          },
        });
        return;
      }
      const delegation = /^\/admin\/users\/([^/]+)\/administrator$/.exec(path);
      if (delegation) {
        const userId = decodeURIComponent(delegation[1]!);
        if (options.role === "admin") {
          await route.fulfill({
            status: 403,
            headers,
            json: {
              error: {
                code: "FORBIDDEN",
                safeMessage: "仅超级管理员可调整管理员权限。",
              },
            },
          });
          return;
        }
        if (userId === "admin-user" || userId === "user-pending") {
          await route.fulfill({
            status: 409,
            headers,
            json: {
              error: {
                code: "ADMIN_CONFLICT",
                safeMessage: "该账号当前不可调整权限。",
              },
            },
          });
          return;
        }
        if (request.method() === "POST") {
          expect(request.postData()).toBeNull();
          state.grants.push(userId);
          state.roles[userId] = "admin";
          await route.fulfill({
            status: 201,
            headers,
            json: {
              data: {
                accessKey: issuedAccessKey,
                administrator: {
                  id: userId,
                  username: "alice",
                  displayName: "Alice",
                  role: "admin",
                },
              },
            },
          });
          return;
        }
        if (request.method() === "DELETE") {
          state.revocations.push(userId);
          state.roles[userId] = "user";
          await route.fulfill({ status: 204, headers });
          return;
        }
      }
      if (path === "/admin/users") {
        state.userQueries.push(Object.fromEntries(url.searchParams));
        const pageNumber = Number(url.searchParams.get("page") || 0);
        const q = url.searchParams.get("q") || "";
        const verification = url.searchParams.get("verification") || "all";
        const searching = !!q || verification !== "all";
        await route.fulfill({
          headers,
          json: {
            data: {
              items: [
                {
                  id: pageNumber ? "user-next-page" : "user-alice",
                  username: pageNumber ? "next-user" : "alice",
                  displayName: pageNumber ? "下一页用户" : "Alice",
                  email: pageNumber
                    ? "next@example.test"
                    : "alice@example.test",
                  emailVerified: true,
                  createdAt: "2026-10-01T08:00:00Z",
                  lastActiveAt: "2026-11-11T02:30:00Z",
                  role: state.roles[
                    pageNumber ? "user-next-page" : "user-alice"
                  ],
                },
                ...(searching || pageNumber
                  ? []
                  : [
                      {
                        id: "user-pending",
                        username: "pending-user",
                        displayName: "待验证用户",
                        email: "pending@example.test",
                        emailVerified: false,
                        createdAt: "2026-11-10T08:00:00Z",
                        lastActiveAt: null,
                        role: state.roles["user-pending"],
                      },
                    ]),
                ...(options.delegationFixture && !searching && !pageNumber
                  ? [
                      {
                        id: "admin-user",
                        username: "administrator",
                        displayName: "后台管理员",
                        email: "admin@example.test",
                        emailVerified: true,
                        createdAt: "2026-01-01T00:00:00Z",
                        lastActiveAt: "2026-11-11T03:00:00Z",
                        role: state.roles["admin-user"],
                      },
                      {
                        id: "user-operator",
                        username: "operator",
                        displayName: "值班管理员",
                        email: "operator@example.test",
                        emailVerified: true,
                        createdAt: "2026-10-01T00:00:00Z",
                        lastActiveAt: null,
                        role: state.roles["user-operator"],
                      },
                    ]
                  : []),
              ],
              total: searching ? 1 : 41,
              page: pageNumber,
              size: 20,
              totalPages: searching ? 1 : 3,
            },
          },
        });
        return;
      }
    }
    await route.fulfill({ status: 404, headers, json: {} });
  });
  return state;
}

async function visitAdmin(page: Page, route = "/dashboard") {
  await page.goto(`/admin.html#${route}`, {
    waitUntil: "domcontentloaded",
  });
}

async function submitLogin(page: Page, identifier: string) {
  await page.locator('input[autocomplete="username"]').fill(identifier);
  await page
    .locator('input[autocomplete="current-password"]')
    .fill("local-admin-password");
  await page.getByLabel("管理员密钥", { exact: true }).fill(unlockKey);
  await page.locator('form button[type="submit"]').click();
}

async function navigateAdmin(page: Page, route: string) {
  if (!(await page.locator(`.admin-app a[href$="#${route}"]:visible`).count()))
    await page
      .getByRole("button", { name: "更多管理功能", exact: true })
      .click();
  await page.locator(`.admin-app a[href$="#${route}"]:visible`).first().click();
}

async function expectNoHorizontalOverflow(page: Page) {
  const widths = await page.locator(".admin-app").evaluate((element) => ({
    viewport: innerWidth,
    document: document.documentElement.scrollWidth,
    app: element.clientWidth,
    appScroll: element.scrollWidth,
  }));
  expect(widths.document).toBeLessThanOrEqual(widths.viewport + 1);
  expect(widths.appScroll).toBeLessThanOrEqual(widths.app + 1);
}

async function mockClipboard(page: Page, value: string, rejectRead = false) {
  await page.addInitScript(
    ({ text, reject }) => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          readText: async () => {
            if (reject)
              throw new DOMException(
                "Clipboard permission denied",
                "NotAllowedError",
              );
            return text;
          },
          writeText: async (copied: string) => {
            (window as unknown as { adminCopiedText: string }).adminCopiedText =
              copied;
          },
        },
      });
    },
    { text: value, reject: rejectRead },
  );
}

async function openHiddenUnlock(page: Page) {
  await page.goto("/settings/data");
  await page.locator(".usage-disclosure > summary").click();
  for (let index = 0; index < 5; index++)
    await page.locator(".admin-entry-trigger").click();
  const dialog = page.getByRole("dialog", { name: "管理员验证", exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function expectIssuedKeyNotPersisted(page: Page) {
  expect(page.url()).not.toContain(issuedAccessKey);
  const raw = await page.evaluate(() =>
    JSON.stringify({
      session: Object.values(sessionStorage),
      local: Object.values(localStorage),
    }),
  );
  expect(raw).not.toContain(issuedAccessKey);
}

test("未登录直达后台仅显示登录，不读取运营数据且不使用聊天账号会话", async ({
  page,
}) => {
  const state = await mockAdminApi(page);
  await visitAdmin(page, "/users");
  await expect(
    page.locator('input[autocomplete="current-password"]'),
  ).toBeVisible();
  await expect(page.locator(".admin-dashboard, .admin-users-page")).toHaveCount(
    0,
  );
  expect(state.overviewDays).toEqual([]);
  expect(state.userQueries).toEqual([]);
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem("stellatalk:auth:session:v1"),
    ),
  ).toBe(workspaceToken);
});

test("普通账号被后端拒绝后不能进入管理页，也不保存管理员会话", async ({
  page,
}) => {
  const state = await mockAdminApi(page);
  await visitAdmin(page);
  await submitLogin(page, "ordinary");
  await expect(page.getByRole("alert")).toContainText(/管理员权限|没有权限/);
  await expect(page.locator(".admin-dashboard, .admin-users-page")).toHaveCount(
    0,
  );
  expect(state.overviewDays).toEqual([]);
  expect(state.userQueries).toEqual([]);
  expect(
    await page.evaluate((key) => {
      const stored = sessionStorage.getItem(key);
      return stored ? JSON.parse(stored).grantToken : null;
    }, adminStorageKey),
  ).toBeFalsy();
  expect(
    await page.evaluate(
      (key) => sessionStorage.getItem(key),
      workspaceStorageKey,
    ),
  ).toBe(workspaceToken);
});

test("管理员登录读取真实接口结果，并可切换7天和30天趋势", async ({ page }) => {
  const state = await mockAdminApi(page);
  await visitAdmin(page);
  await submitLogin(page, "administrator");
  await expect(
    page.getByRole("heading", { name: "仪表盘", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".admin-metrics")).toContainText("12,480");
  await expect(page.locator(".admin-metrics")).toContainText("842");
  await expect(page.locator(".admin-metrics")).toContainText("3,260");
  await expect.poll(() => state.overviewDays).toContain(7);
  await page.getByRole("button", { name: "30 天", exact: true }).click();
  await expect.poll(() => state.overviewDays.at(-1)).toBe(30);
  await expect(
    page.getByRole("button", { name: "30 天", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".admin-trend-chart")).toBeVisible();
  expect(
    await page.evaluate(
      (key) => JSON.parse(sessionStorage.getItem(key) || "{}").grantToken,
      adminStorageKey,
    ),
  ).toBe(grantToken);
});

test("用户列表支持分页、搜索、邮箱验证筛选，并明确缺少历史活跃记录", async ({
  page,
}) => {
  const state = await mockAdminApi(page, { signedIn: true });
  await visitAdmin(page, "/users");
  await expect(
    page.getByRole("heading", { name: "用户管理", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".admin-users-page")).toContainText("Alice");
  await expect(page.locator(".admin-users-page")).toContainText("暂无活跃记录");
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect.poll(() => state.userQueries.at(-1)?.page).toBe("1");
  await expect(page.locator(".admin-users-page")).toContainText("下一页用户");
  await page.getByLabel("搜索用户", { exact: true }).fill("alice");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await expect.poll(() => state.userQueries.at(-1)?.q).toBe("alice");
  expect(state.userQueries.at(-1)?.page).toBe("0");
  await page
    .getByLabel("邮箱验证状态", { exact: true })
    .selectOption("verified");
  await expect
    .poll(() => state.userQueries.at(-1)?.verification)
    .toBe("verified");
  await expect(
    page.getByRole("button", { name: "下一页", exact: true }),
  ).toBeDisabled();
});

test("统计服务失败显示重试提示，不能把错误显示成0人", async ({ page }) => {
  await mockAdminApi(page, { signedIn: true, overviewFailures: 1 });
  await visitAdmin(page);
  await expect(
    page.getByText("概览暂时无法加载", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".admin-metrics")).toHaveCount(0);
  await page.getByRole("button", { name: "重新加载", exact: true }).click();
  await expect(page.locator(".admin-metrics")).toContainText("12,480");
});

test("退出管理后台清理独立会话，并保留聊天账号会话", async ({ page }) => {
  const state = await mockAdminApi(page, { signedIn: true });
  await visitAdmin(page);
  await expect(page.locator(".admin-dashboard")).toBeVisible();
  await page
    .getByRole("button", { name: /退出/ })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page).toHaveURL(/\/settings\/data$/);
  expect(
    await page.evaluate((key) => sessionStorage.getItem(key), adminStorageKey),
  ).toBeNull();
  expect(
    await page.evaluate(
      (key) => sessionStorage.getItem(key),
      workspaceStorageKey,
    ),
  ).toBe(workspaceToken);
  expect(state.logouts).toContain(`Bearer ${adminToken}`);
  expect(state.locks).toContain(`Bearer ${adminToken}`);
});

test("借用聊天账号解锁后台后锁定只撤销管理授权，不注销聊天账号", async ({
  page,
}) => {
  const state = await mockAdminApi(page, { signedIn: true, borrowed: true });
  await visitAdmin(page);
  await expect(page.locator(".admin-dashboard")).toBeVisible();
  await page
    .getByRole("button", { name: /退出|锁定/ })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page.locator(".admin-dashboard")).toHaveCount(0);
  expect(
    await page.evaluate(
      (key) => sessionStorage.getItem(key),
      workspaceStorageKey,
    ),
  ).toBe(workspaceToken);
  expect(state.locks).toContain(`Bearer ${workspaceToken}`);
  expect(state.logouts).toEqual([]);
});

test("后台授权过期后清空已显示的统计，要求重新输入管理员密钥", async ({
  page,
}) => {
  const state = await mockAdminApi(page, { signedIn: true });
  await visitAdmin(page);
  await expect(page.locator(".admin-metrics")).toContainText("12,480");
  state.expireGrant = true;
  await page.getByRole("button", { name: "刷新概览", exact: true }).click();
  await expect(page.locator(".admin-dashboard")).toHaveCount(0);
  await expect(page.getByLabel("管理员密钥", { exact: true })).toBeVisible();
  expect(
    await page.evaluate((key) => {
      const stored = sessionStorage.getItem(key);
      return stored ? JSON.parse(stored).grantToken : null;
    }, adminStorageKey),
  ).toBeFalsy();
});

test("设置页连续5次点击版本可用同一账号密钥进入后台，退出返回原页且不注销聊天", async ({
  page,
}) => {
  const state = await mockAdminApi(page);
  await page.goto("/settings/data?from=admin-test");
  await page.locator(".usage-disclosure > summary").click();
  const trigger = page.locator(".admin-entry-trigger");
  await expect(trigger).toBeVisible();
  for (let index = 0; index < 4; index++) await trigger.click();
  await expect(
    page.getByRole("dialog", { name: "管理员验证", exact: true }),
  ).toHaveCount(0);
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "管理员验证", exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("管理员密钥", { exact: true }).fill(unlockKey);
  await dialog.getByRole("button", { name: "进入后台", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\.html#\/dashboard$/);
  await expect(page.locator(".admin-metrics")).toContainText("12,480");
  expect(page.url()).not.toContain(unlockKey);
  expect(page.url()).not.toContain(workspaceToken);
  expect(page.url()).not.toContain(grantToken);
  const borrowed = await page.evaluate(
    (key) => JSON.parse(sessionStorage.getItem(key) || "{}"),
    adminStorageKey,
  );
  expect(borrowed).toMatchObject({
    accessToken: workspaceToken,
    grantToken,
    ownsAuthSession: false,
    returnPath: "/settings/data?from=admin-test",
  });
  await page
    .getByRole("button", { name: "退出后台", exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page).toHaveURL(/\/settings\/data\?from=admin-test$/);
  await expect(page.locator(".usage-disclosure")).toBeVisible();
  expect(
    await page.evaluate(
      (key) => sessionStorage.getItem(key),
      workspaceStorageKey,
    ),
  ).toBe(workspaceToken);
  expect(
    await page.evaluate((key) => sessionStorage.getItem(key), adminStorageKey),
  ).toBeNull();
  expect(state.locks).toContain(`Bearer ${workspaceToken}`);
  expect(state.logouts).toEqual([]);
});

test("管理员界面在320、390、768和1366宽度均可操作且无横向溢出", async ({
  page,
}, testInfo) => {
  await mockAdminApi(page, { signedIn: true });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await visitAdmin(page);
  for (const width of [320, 390, 768, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.locator(".admin-dashboard")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: testInfo.outputPath(`dashboard-${width}.png`),
      fullPage: true,
    });
    await navigateAdmin(page, "/users");
    await expect(page.getByLabel("搜索用户", { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: testInfo.outputPath(`users-${width}.png`),
      fullPage: true,
    });
    await navigateAdmin(page, "/system");
    await expect(
      page.getByRole("heading", { name: "系统信息", exact: true }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await navigateAdmin(page, "/dashboard");
  }
  expect(errors).toEqual([]);
});

for (const width of [1366, 390, 320]) {
  test(`超级管理员在${width}宽度可授权和撤销管理员，密钥仅显示一次且支持复制`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    const state = await mockAdminApi(page, {
      signedIn: true,
      delegationFixture: true,
    });
    await mockClipboard(page, "");
    await visitAdmin(page, "/users");
    await expect(page.locator(".admin-shell")).toHaveAttribute(
      "data-admin-role",
      "super_admin",
    );
    const pending = page
      .getByRole("button", { name: "授予 待验证用户 管理员权限", exact: true })
      .filter({ visible: true });
    await expect(pending).toBeDisabled();
    await expect(
      page.getByRole("button", { name: /(?:授予|撤销) 后台管理员 管理员权限/ }),
    ).toHaveCount(0);
    await expect(
      page
        .locator('.admin-role-badge[data-role="super_admin"]')
        .filter({ visible: true }),
    ).toHaveText("超级管理员");

    const grant = page
      .getByRole("button", { name: "授予 Alice 管理员权限", exact: true })
      .filter({ visible: true });
    await grant.click();
    const confirmation = page.getByRole("dialog", {
      name: "授予管理员权限",
      exact: true,
    });
    await expect(confirmation).toBeVisible();
    await confirmation
      .getByRole("button", { name: "取消", exact: true })
      .click();
    await expect(confirmation).toHaveCount(0);
    expect(state.grants).toEqual([]);
    await grant.click();
    await expectNoHorizontalOverflow(page);
    const confirmationBounds = await confirmation.boundingBox();
    expect(confirmationBounds).not.toBeNull();
    expect(confirmationBounds!.x).toBeGreaterThanOrEqual(0);
    expect(
      confirmationBounds!.x + confirmationBounds!.width,
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: testInfo.outputPath(`grant-confirmation-${width}.png`),
      fullPage: true,
    });
    await confirmation
      .getByRole("button", { name: "确认授权", exact: true })
      .click();
    await expect.poll(() => state.grants).toEqual(["user-alice"]);

    const keyDialog = page.getByRole("dialog", {
      name: "管理员密钥已生成",
      exact: true,
    });
    await expect(keyDialog).toBeVisible();
    await expect(keyDialog.locator(".admin-issued-key")).toHaveText(
      issuedAccessKey,
    );
    await expectIssuedKeyNotPersisted(page);
    await expectNoHorizontalOverflow(page);
    const keyBounds = await keyDialog.boundingBox();
    expect(keyBounds).not.toBeNull();
    expect(keyBounds!.x).toBeGreaterThanOrEqual(0);
    expect(keyBounds!.x + keyBounds!.width).toBeLessThanOrEqual(width);
    const keyWidths = await keyDialog.evaluate((element) => ({
      width: element.clientWidth,
      scroll: element.scrollWidth,
    }));
    expect(keyWidths.scroll).toBeLessThanOrEqual(keyWidths.width + 1);
    await page.screenshot({
      path: testInfo.outputPath(`issued-key-${width}.png`),
      fullPage: true,
    });
    await keyDialog
      .getByRole("button", { name: "复制密钥", exact: true })
      .click();
    await expect(keyDialog.getByRole("status")).toHaveText("密钥已复制");
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { adminCopiedText: string }).adminCopiedText,
      ),
    ).toBe(issuedAccessKey);
    await keyDialog
      .getByRole("button", { name: "已保存，关闭", exact: true })
      .click();
    await expect(page.locator(".admin-issued-key")).toHaveCount(0);
    await expectIssuedKeyNotPersisted(page);
    await navigateAdmin(page, "/system");
    await navigateAdmin(page, "/users");
    await expect(page.locator(".admin-issued-key")).toHaveCount(0);

    await page
      .getByRole("button", { name: "撤销 Alice 管理员权限", exact: true })
      .filter({ visible: true })
      .click();
    const revokeDialog = page.getByRole("dialog", {
      name: "撤销管理员权限",
      exact: true,
    });
    await expect(revokeDialog).toBeVisible();
    await revokeDialog
      .getByRole("button", { name: "确认撤销", exact: true })
      .click();
    await expect.poll(() => state.revocations).toEqual(["user-alice"]);
    await expect(page.getByRole("status")).toContainText(
      "已撤销 Alice 的管理员权限。",
    );
    await expect(grant).toBeEnabled();
    expect(state.roles["user-alice"]).toBe("user");
    await expectIssuedKeyNotPersisted(page);
    await expectNoHorizontalOverflow(page);
  });
}

test("离开用户页面清空尚未关闭的一次性密钥，返回或刷新均不再展示", async ({
  page,
}) => {
  await mockAdminApi(page, { signedIn: true, delegationFixture: true });
  await visitAdmin(page, "/users");
  await page
    .getByRole("button", { name: "授予 Alice 管理员权限", exact: true })
    .filter({ visible: true })
    .click();
  await page
    .getByRole("dialog", { name: "授予管理员权限", exact: true })
    .getByRole("button", { name: "确认授权", exact: true })
    .click();
  await expect(page.locator(".admin-issued-key")).toHaveText(issuedAccessKey);
  await page.evaluate(() => {
    window.location.hash = "#/system";
  });
  await expect(
    page.getByRole("heading", { name: "系统信息", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".admin-issued-key")).toHaveCount(0);
  await expectIssuedKeyNotPersisted(page);
  await navigateAdmin(page, "/users");
  await expect(page.locator(".admin-issued-key")).toHaveCount(0);
  await page.reload();
  await expect(
    page
      .getByRole("button", { name: "撤销 Alice 管理员权限", exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await expect(page.locator(".admin-issued-key")).toHaveCount(0);
  await expectIssuedKeyNotPersisted(page);
});

for (const width of [1366, 390]) {
  test(`普通管理员在${width}宽度可查看后台但不能分配管理权限`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const state = await mockAdminApi(page, {
      signedIn: true,
      role: "admin",
      delegationFixture: true,
    });
    await visitAdmin(page);
    await expect(page.locator(".admin-shell")).toHaveAttribute(
      "data-admin-role",
      "admin",
    );
    await expect(
      page
        .locator(
          ".admin-account small, .admin-mobile-header .admin-brand-copy small",
        )
        .filter({ visible: true }),
    ).toHaveText("管理员");
    await expect(page.locator(".admin-metrics")).toContainText("12,480");
    await navigateAdmin(page, "/users");
    await expect(page.locator(".admin-users-page")).toContainText("Alice");
    await expect(
      page.getByRole("button", { name: /(?:授予|撤销) .+ 管理员权限/ }),
    ).toHaveCount(0);
    await navigateAdmin(page, "/system");
    await expect(
      page.getByRole("heading", { name: "系统信息", exact: true }),
    ).toBeVisible();
    expect(state.grants).toEqual([]);
    expect(state.revocations).toEqual([]);
    await expectNoHorizontalOverflow(page);
  });
}

test("后端拒绝并发变更的管理员授权时保留普通用户状态且不泄露密钥", async ({
  page,
}) => {
  const state = await mockAdminApi(page, { signedIn: true });
  await page.route("**/api/v1/admin/users/user-alice/administrator", (route) =>
    route.fulfill({
      status: 409,
      json: {
        error: {
          code: "ADMIN_CONFLICT",
          safeMessage: "用户验证邮箱后才可授予管理员权限。",
        },
      },
    }),
  );
  await visitAdmin(page, "/users");
  const grant = page
    .getByRole("button", { name: "授予 Alice 管理员权限", exact: true })
    .filter({ visible: true });
  await grant.click();
  const confirmation = page.getByRole("dialog", {
    name: "授予管理员权限",
    exact: true,
  });
  await confirmation
    .getByRole("button", { name: "确认授权", exact: true })
    .click();
  await expect(confirmation.getByRole("alert")).toContainText(
    "用户验证邮箱后才可授予管理员权限。",
  );
  await expect(page.locator(".admin-issued-key")).toHaveCount(0);
  expect(state.grants).toEqual([]);
  expect(state.roles["user-alice"]).toBe("user");
  await confirmation.getByRole("button", { name: "取消", exact: true }).click();
  await expect(grant).toBeEnabled();
  await expectIssuedKeyNotPersisted(page);
});

test("后台登录和仪表盘阻止控件拖拽虚影，保留文本编辑选择粘贴及导航点击", async ({
  page,
}) => {
  const state = await mockAdminApi(page);
  await visitAdmin(page);
  await expect(
    page.getByRole("button", { name: "登录后台", exact: true }),
  ).toBeVisible();
  const defaults = (target: Locator) =>
    target.evaluate((element) => {
      const drag = new DragEvent("dragstart", {
        bubbles: true,
        cancelable: true,
      });
      const menu = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
      });
      const paste = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
      });
      element.dispatchEvent(drag);
      element.dispatchEvent(menu);
      element.dispatchEvent(paste);
      return {
        drag: drag.defaultPrevented,
        menu: menu.defaultPrevented,
        paste: paste.defaultPrevented,
        userDrag:
          getComputedStyle(element).getPropertyValue("-webkit-user-drag"),
      };
    });
  for (const target of [
    page.getByRole("button", { name: "登录后台", exact: true }),
    page.getByRole("link", { name: "返回软件", exact: true }),
    page.locator(".admin-brand-mark svg"),
    page.locator(".admin-brand-mark svg path").first(),
  ])
    expect((await defaults(target)).drag).toBe(true);
  expect(
    (await defaults(page.locator("form button[type=submit]"))).userDrag,
  ).toBe("none");
  const identifier = page.locator('input[autocomplete="username"]');
  await identifier.fill("可编辑的管理员账号");
  expect(await defaults(identifier)).toMatchObject({
    drag: false,
    menu: false,
    paste: false,
  });
  await expect(identifier).toHaveValue("可编辑的管理员账号");
  const keyInput = page.getByLabel("管理员密钥", { exact: true });
  expect(await defaults(keyInput)).toMatchObject({
    drag: false,
    menu: false,
    paste: false,
  });
  await submitLogin(page, "administrator");
  await expect(page.locator(".admin-dashboard")).toBeVisible();
  const refresh = page.getByRole("button", { name: "刷新概览", exact: true });
  const users = page.locator('.admin-app a[href$="#/users"]:visible').first();
  for (const target of [
    refresh,
    users,
    users.locator("svg"),
    users.locator("svg path").first(),
  ])
    expect((await defaults(target)).drag).toBe(true);
  await page.locator("#admin-main").evaluate((element) => {
    const host = document.createElement("section");
    host.dataset.testid = "admin-drag-fixture";
    host.innerHTML =
      '<img data-testid="admin-dynamic-image" alt="动态测试图" src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" /><textarea data-testid="admin-editable-textarea" aria-label="测试编辑框"></textarea><div data-testid="admin-editable-content" contenteditable="true">可编辑内容</div><p data-testid="admin-selectable-text">可选择并复制的后台统计说明</p>';
    element.append(host);
  });
  const dynamicImage = page.getByTestId("admin-dynamic-image");
  expect(await defaults(dynamicImage)).toMatchObject({
    drag: true,
    userDrag: "none",
  });
  for (const [testId, value] of [
    ["admin-editable-textarea", "多行编辑内容\n保留长按粘贴"],
    ["admin-editable-content", "编辑区域依然可以输入"],
  ]) {
    const editable = page.getByTestId(testId!);
    await editable.fill(value!);
    expect(await defaults(editable)).toMatchObject({
      drag: false,
      menu: false,
      paste: false,
    });
    if (testId === "admin-editable-textarea")
      await expect(editable).toHaveValue(value!);
    else await expect(editable).toHaveText(value!);
  }
  const plain = page.getByTestId("admin-selectable-text");
  const selected = await plain.evaluate((element) => {
    const selection = window.getSelection()!;
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
    const drag = new DragEvent("dragstart", {
      bubbles: true,
      cancelable: true,
    });
    element.dispatchEvent(drag);
    const result = {
      text: selection.toString(),
      drag: drag.defaultPrevented,
      userSelect: getComputedStyle(element).userSelect,
    };
    selection.removeAllRanges();
    return result;
  });
  expect(selected.text).toBe("可选择并复制的后台统计说明");
  expect(selected.drag).toBe(false);
  expect(selected.userSelect).not.toBe("none");
  await refresh.click();
  await expect.poll(() => state.overviewDays.length).toBeGreaterThan(1);
  await users.click();
  await expect(page).toHaveURL(/#\/users$/u);
  await expect(page.getByLabel("搜索用户", { exact: true })).toBeVisible();
  expect(state.userQueries.length).toBeGreaterThan(0);
});

test("隐藏管理员入口可粘贴并修剪剪贴板密钥，密码输入保持原生粘贴菜单", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockAdminApi(page);
  await mockClipboard(page, `  \n${unlockKey}\n  `);
  const dialog = await openHiddenUnlock(page);
  const keyInput = dialog.getByLabel("管理员密钥", { exact: true });
  await expect(keyInput).toHaveAttribute("type", "password");
  const defaults = await keyInput.evaluate((element) => {
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    const menu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    element.dispatchEvent(paste);
    element.dispatchEvent(menu);
    return {
      pastePrevented: paste.defaultPrevented,
      menuPrevented: menu.defaultPrevented,
    };
  });
  expect(defaults).toEqual({ pastePrevented: false, menuPrevented: false });
  await dialog.getByRole("button", { name: "粘贴", exact: true }).click();
  await expect(keyInput).toHaveValue(unlockKey);
  await dialog.getByRole("button", { name: "进入后台", exact: true }).click();
  await expect(page.locator(".admin-metrics")).toContainText("12,480");
  expect(page.url()).not.toContain(unlockKey);
});

test("剪贴板读取被拒绝时提示长按粘贴，并仍能手动输入管理员密钥进入后台", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await mockAdminApi(page);
  await mockClipboard(page, "", true);
  const dialog = await openHiddenUnlock(page);
  await dialog.getByRole("button", { name: "粘贴", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "无法直接读取剪贴板，请长按输入框并选择「粘贴」。",
  );
  const keyInput = dialog.getByLabel("管理员密钥", { exact: true });
  await expect(keyInput).toHaveValue("");
  await keyInput.fill(unlockKey);
  await dialog.getByRole("button", { name: "进入后台", exact: true }).click();
  await expect(page.locator(".admin-metrics")).toContainText("12,480");
  await expectNoHorizontalOverflow(page);
});

test("独立后台APK内的实际网页资产支持登录、授权及原地退出", async ({
  page,
}, testInfo) => {
  const previewUrl = process.env.ADMIN_STANDALONE_PREVIEW_URL;
  test.skip(!previewUrl, "仅在提供独立后台构建预览地址时验证打包资产");
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await mockAdminApi(page, { delegationFixture: true });
  await mockClipboard(page, "");
  await page.goto(new URL("/#/dashboard", previewUrl!).href);
  await expect(
    page.getByRole("link", { name: "返回软件", exact: true }),
  ).toHaveCount(0);
  await submitLogin(page, "administrator");
  await expect(page.locator(".admin-metrics")).toContainText("12,480");
  await navigateAdmin(page, "/users");
  await page
    .getByRole("button", { name: "授予 Alice 管理员权限", exact: true })
    .filter({ visible: true })
    .click();
  await page
    .getByRole("dialog", { name: "授予管理员权限", exact: true })
    .getByRole("button", { name: "确认授权", exact: true })
    .click();
  const keyDialog = page.getByRole("dialog", {
    name: "管理员密钥已生成",
    exact: true,
  });
  await expect(keyDialog.locator(".admin-issued-key")).toHaveText(
    issuedAccessKey,
  );
  await expectIssuedKeyNotPersisted(page);
  await expectNoHorizontalOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath("standalone-apk-issued-key-390.png"),
    fullPage: true,
  });
  await keyDialog
    .getByRole("button", { name: "已保存，关闭", exact: true })
    .click();
  await page
    .getByRole("button", { name: "退出后台", exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await expect(
    page.locator('input[autocomplete="current-password"]'),
  ).toBeVisible();
  await expect(
    page.locator('input[autocomplete="current-password"]'),
  ).toHaveValue("");
  await expect(page.getByLabel("管理员密钥", { exact: true })).toHaveValue("");
  await expect(
    page.getByRole("link", { name: "返回软件", exact: true }),
  ).toHaveCount(0);
  expect(new URL(page.url()).origin).toBe(new URL(previewUrl!).origin);
  expect(new URL(page.url()).pathname).toBe("/");
  expect(
    await page.evaluate((key) => sessionStorage.getItem(key), adminStorageKey),
  ).toBeNull();
  expect(state.locks).toContain(`Bearer ${adminToken}`);
  expect(state.logouts).toContain(`Bearer ${adminToken}`);
  await expectIssuedKeyNotPersisted(page);
  await expectNoHorizontalOverflow(page);
});
