import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

const user = {
  id: "workspace-ui-test",
  username: "workspace-test",
  displayName: "我",
  email: "workspace@example.test",
  emailVerified: true,
  avatar: null,
  bio: "",
  locale: "zh-CN",
  timeZone: "Asia/Shanghai",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};
const headers = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};
function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
async function seed(page: Page) {
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/chats", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".app-shell")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const path = "/src/data/db/index.ts";
        const { db } = await import(/* @vite-ignore */ path);
        return !!(await db.settings.get("account:profile:workspace-ui-test"));
      }),
    )
    .toBe(true);
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts",
      storePath = "/src/stores/workspace.ts",
      keyPath = "/src/core/security/credentials.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    const { credentials } = await import(/* @vite-ignore */ keyPath);
    const now = Date.now();
    await db.personas.put({
      id: "startup-persona",
      name: "本机伙伴",
      avatar: "星",
      description: "",
      systemPrompt: "",
      connectionId: "",
      model: "",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.conversations.put({
      id: "startup-chat",
      kind: "private",
      title: "启动测试",
      personaId: "startup-persona",
      createdAt: now,
      lastMessageAt: now,
    });
    await db.settings.put({
      key: "account:profile:workspace-ui-test",
      value: {
        userName: "我",
        userAvatar: "甲",
        userCover: "",
        userSignature: "已保存的签名",
      },
    });
    await credentials.set(
      "startup-test-key",
      "sk-synthetic-local-startup-test",
    );
    await useWorkspaceStore().refresh();
  });
  await expect(
    page.locator('.recent-main[href="/chats/startup-chat"]'),
  ).toBeVisible();
}
async function locallyRestored(page: Page) {
  return page.evaluate(async () => {
    const path = performance
      .getEntriesByType("resource")
      .find(
        (entry) => new URL(entry.name).pathname === "/src/core/auth/session.ts",
      )!.name;
    const { authState } = await import(/* @vite-ignore */ path);
    return authState.locallyRestored;
  });
}

test("已验证会话先显示本机列表和本机头像，慢复核不挡首屏", async ({ page }) => {
  await seed(page);
  const pending = gate();
  let completed = false;
  await page.route("**/api/v1/me", async (route) => {
    await pending.promise;
    completed = true;
    await route.fulfill({ headers, json: { data: user } });
  });
  const started = Date.now();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.locator('.recent-main[href="/chats/startup-chat"]'),
  ).toBeVisible();
  expect(completed).toBe(false);
  expect(await locallyRestored(page)).toBe(true);
  await expect(page.locator(".sidebar-profile .user-avatar")).toContainText(
    "甲",
  );
  await test.info().attach("cached-startup-timing", {
    body: JSON.stringify({
      shellMs: Date.now() - started,
      verifiedBeforeNetwork: true,
    }),
    contentType: "application/json",
  });
  await page.screenshot({
    path: "artifacts/startup-speed/cached-list-before-network-393.png",
  });
  pending.release();
  await expect.poll(() => locallyRestored(page)).toBe(false);
});

test("离线保留当前账号本机内容，身份缓存不复制 token 或业务数据", async ({
  page,
}) => {
  await seed(page);
  await page.route("**/api/v1/me", (route) =>
    route.abort("internetdisconnected"),
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.locator('.recent-main[href="/chats/startup-chat"]'),
  ).toBeVisible();
  const result = await page.evaluate(async () => {
    const path = performance
      .getEntriesByType("resource")
      .find(
        (entry) => new URL(entry.name).pathname === "/src/core/auth/session.ts",
      )!.name;
    const { authState } = await import(/* @vite-ignore */ path);
    return {
      id: authState.user?.id,
      cache: sessionStorage.getItem("stellatalk:auth:verified:v1"),
      token: sessionStorage.getItem("stellatalk:auth:session:v1"),
    };
  });
  expect(result.id).toBe(user.id);
  expect(result.cache).not.toContain(result.token!);
  expect(result.cache).not.toContain("startup-chat");
  await expect(page.locator(".auth-bootstrap")).toHaveCount(0);
});

test("后台401马上锁定工作区和凭据，移除身份缓存", async ({ page }) => {
  await seed(page);
  const pending = gate();
  await page.route("**/api/v1/me", async (route) => {
    await pending.promise;
    await route.fulfill({
      status: 401,
      headers,
      json: { error: { code: "SESSION_EXPIRED", safeMessage: "请重新登录" } },
    });
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.locator('.recent-main[href="/chats/startup-chat"]'),
  ).toBeVisible();
  pending.release();
  await expect(page.locator(".auth-login-submit")).toBeVisible();
  await expect(page.locator(".app-shell")).toHaveCount(0);
  expect(
    await page.evaluate(async () => {
      const path = "/src/core/security/credentials.ts";
      const { credentials } = await import(/* @vite-ignore */ path);
      return {
        token: sessionStorage.getItem("stellatalk:auth:session:v1"),
        cache: sessionStorage.getItem("stellatalk:auth:verified:v1"),
        keyReady: credentials.has("startup-test-key"),
      };
    }),
  ).toEqual({ token: null, cache: null, keyReady: false });
});

test("过期缓存不展示本机内容，连接超时后可直接重试原会话", async ({ page }) => {
  test.setTimeout(30_000);
  await seed(page);
  await page.evaluate(() => {
    const key = "stellatalk:auth:verified:v1",
      value = JSON.parse(sessionStorage.getItem(key)!);
    value.expiresAt = Date.now() - 1;
    sessionStorage.setItem(key, JSON.stringify(value));
  });
  const pending = gate();
  let first = true;
  await page.route("**/api/v1/me", async (route) => {
    if (first) {
      first = false;
      await pending.promise;
    }
    await route
      .fulfill({ headers, json: { data: user } })
      .catch(() => undefined);
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".auth-bootstrap")).toBeVisible();
  await expect(
    page.locator('.recent-main[href="/chats/startup-chat"]'),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "重新连接账号", exact: true }),
  ).toBeVisible({ timeout: 10_000 });
  pending.release();
  await page.getByRole("button", { name: "重新连接账号", exact: true }).click();
  await expect(
    page.locator('.recent-main[href="/chats/startup-chat"]'),
  ).toBeVisible();
});
