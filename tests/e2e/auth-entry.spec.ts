import { expect, test } from "@playwright/test";

test("opens the login screen before any local workspace view", async ({
  page,
}, testInfo) => {
  // The first visit compiles the whole Vite module graph and can exceed the
  // default 30 s on a cold local dev server.
  test.slow();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: "樱绊永远都在" }),
  ).toBeVisible();
  await expect(page.locator(".app-shell")).toHaveCount(0);
  const desktopPanel = await page.locator(".auth-panel").boundingBox();
  expect(desktopPanel).not.toBeNull();
  expect(desktopPanel!.width).toBeLessThanOrEqual(420);
  expect(desktopPanel!.x).toBeGreaterThan(0);
  await page.screenshot({ path: testInfo.outputPath("login-desktop.png") });

  await page.setViewportSize({ width: 390, height: 844 });

  await expect(
    page.getByRole("heading", { name: "樱绊永远都在" }),
  ).toBeVisible();
  await expect(
    page.locator(".auth-tabs, .auth-footer, .auth-eyebrow"),
  ).toHaveCount(0);
  await expect(page.getByLabel("用户名或邮箱")).toBeVisible();
  await expect(page.locator(".app-shell")).toHaveCount(0);
  await expect(page.locator(".auth-submit")).toHaveCSS(
    "background-color",
    "rgb(184, 208, 202)",
  );
  await expect(page.locator(".auth-brand .auth-logo")).toHaveCSS(
    "box-shadow",
    "none",
  );
  await expect(page.locator(".auth-brand .auth-logo")).toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)",
  );
  await expect(page.locator(".auth-login-submit")).toHaveCSS(
    "color",
    "rgb(36, 67, 68)",
  );
  await expect(page.locator(".auth-login-submit")).toHaveCSS(
    "background-image",
    "linear-gradient(115deg, rgb(159, 200, 197) 0%, rgb(197, 213, 203) 55%, rgb(230, 220, 202) 100%)",
  );

  const panel = await page.locator(".auth-panel").boundingBox();
  expect(panel).not.toBeNull();
  expect(panel!.x).toBeGreaterThanOrEqual(0);
  expect(panel!.x + panel!.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: testInfo.outputPath("login-mobile.png") });

  await page.getByRole("button", { name: "新用户注册", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "创建你的账号" }),
  ).toBeVisible();
  await expect(page.getByLabel("邮箱")).toBeVisible();
});

test("keeps auth modes top-aligned on mobile without page scrolling", async ({
  page,
}) => {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
    { width: 360, height: 640 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "樱绊永远都在" }),
    ).toBeVisible();
    const login = await page.locator(".auth-panel").boundingBox();
    expect(login).not.toBeNull();
    const loginPage = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
    }));
    expect(loginPage.scrollHeight).toBeLessThanOrEqual(
      loginPage.innerHeight + 1,
    );
    expect(login!.y).toBeGreaterThanOrEqual(0);
    expect(login!.y + login!.height).toBeLessThanOrEqual(viewport.height + 1);
    if (viewport.width <= 900) expect(login!.y).toBeLessThan(80);
  }

  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/");
  await page.getByRole("button", { name: "新用户注册", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "创建你的账号" }),
  ).toBeVisible();
  const registerPage = await page.evaluate(() => ({
    scrollHeight: document.documentElement.scrollHeight,
    innerHeight: window.innerHeight,
    panel: document.querySelector(".auth-panel")?.getBoundingClientRect(),
  }));
  expect(registerPage.scrollHeight).toBeLessThanOrEqual(
    registerPage.innerHeight + 1,
  );
  expect(registerPage.panel!.top).toBeGreaterThanOrEqual(0);
  expect(registerPage.panel!.top).toBeLessThan(40);
  expect(registerPage.panel!.bottom).toBeLessThanOrEqual(
    registerPage.innerHeight + 1,
  );
});

test("accepts Chinese usernames and sends them unchanged when registering", async ({
  page,
}) => {
  await page.route("**/api/v1/auth/register", async (route) => {
    await route.fulfill({
      status: 202,
      json: { data: { message: "验证邮件已发送" } },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "新用户注册", exact: true }).click();
  const username = page.getByLabel("用户名", { exact: true });
  await username.fill("星语小庭");
  await page.getByLabel("邮箱", { exact: true }).fill("test@example.com");
  await page.locator('input[name="new-password"]').fill("test-password-123");
  await page.getByLabel("确认密码").fill("test-password-123");
  expect(
    await username.evaluate((input: HTMLInputElement) => input.checkValidity()),
  ).toBe(true);
  await page
    .getByRole("checkbox", { name: "我已阅读并同意用户协议和隐私政策" })
    .check();
  const request = page.waitForRequest("**/api/v1/auth/register");
  await page.locator("button.auth-submit").click();
  expect((await request).postDataJSON().username).toBe("星语小庭");
  await expect(page.getByRole("heading", { name: "验证邮箱" })).toBeVisible();
});

test("resets a forgotten password and returns to login", async ({ page }) => {
  await page.route("**/api/v1/auth/forgot-password", async (route) => {
    await route.fulfill({
      status: 202,
      json: {
        data: { message: "如果账号信息可用，密码重置验证码会发送到对应邮箱。" },
      },
    });
  });
  await page.route("**/api/v1/auth/reset-password", async (route) => {
    await route.fulfill({ status: 200, json: { data: { reset: true } } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "忘记密码？" }).click();
  await expect(page.getByRole("heading", { name: "重置密码" })).toBeVisible();

  await page.getByLabel("注册邮箱").fill("person@example.com");
  const forgotRequest = page.waitForRequest("**/api/v1/auth/forgot-password");
  await page.getByRole("button", { name: "发送验证码" }).click();
  expect((await forgotRequest).postDataJSON()).toEqual({
    email: "person@example.com",
  });
  await expect(
    page.getByText("如果账号信息可用，密码重置验证码会发送到对应邮箱。"),
  ).toBeVisible();

  await page.getByLabel("邮箱验证码").fill("123456");
  await page.getByLabel("新密码（至少 10 个字符）").fill("new-password-123");
  await page.getByLabel("确认新密码").fill("new-password-123");
  const resetRequest = page.waitForRequest("**/api/v1/auth/reset-password");
  await page.getByRole("button", { name: "重置密码", exact: true }).click();
  expect((await resetRequest).postDataJSON()).toEqual({
    email: "person@example.com",
    code: "123456",
    newPassword: "new-password-123",
  });
  await expect(
    page.getByRole("heading", { name: "樱绊永远都在" }),
  ).toBeVisible();
  await expect(page.getByText("密码已重置，请使用新密码登录。")).toBeVisible();
});

test("keeps username length and forbidden-character checks with Chinese names", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新用户注册", exact: true }).click();
  const username = page.getByLabel("用户名", { exact: true });
  for (const value of [
    "星语",
    "星".repeat(33),
    "星语 庭",
    "星语@庭",
    "星语😀",
    "星语\u200b庭",
  ]) {
    await username.fill(value);
    expect(
      await username.evaluate((input: HTMLInputElement) =>
        input.checkValidity(),
      ),
    ).toBe(false);
  }
  for (const value of [
    "星语庭",
    "星语_user-1.test",
    "星".repeat(32),
    "𠀀𠀁𠀂",
  ]) {
    await username.fill(value);
    expect(
      await username.evaluate((input: HTMLInputElement) =>
        input.checkValidity(),
      ),
    ).toBe(true);
  }
});

test("login and registration errors stay readable at desktop and narrow widths", async ({
  page,
}, testInfo) => {
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "*",
  };
  await page.route("**/api/v1/auth/register", async (route) => {
    await route.fulfill(
      route.request().method() === "OPTIONS"
        ? { status: 204, headers: cors }
        : {
            status: 409,
            headers: cors,
            json: {
              error: {
                code: "USERNAME_TAKEN",
                safeMessage: "此用户名已被使用，请换一个名字后重试。",
              },
            },
          },
    );
  });
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
    await page.goto("/login");
    await expect(
      page.getByRole("heading", { name: "樱绊永远都在", exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath(`login-${width}.png`),
      fullPage: true,
      animations: "disabled",
    });
    await page.getByRole("button", { name: "新用户注册", exact: true }).click();
    await page.getByLabel("用户名", { exact: true }).fill("星语小庭");
    await page.getByLabel("邮箱", { exact: true }).fill("test@example.test");
    await page
      .locator('input[name="new-password"]')
      .fill("review-password-123");
    await page
      .getByLabel("确认密码", { exact: true })
      .fill("review-password-123");
    await page
      .getByRole("checkbox", { name: "我已阅读并同意用户协议和隐私政策" })
      .check();
    await page.locator("button.auth-submit").click();
    await expect(page.getByRole("alert")).toContainText("此用户名已被使用");
    await page.getByLabel("用户名", { exact: true }).focus();
    await expect(page.getByLabel("用户名", { exact: true })).toBeFocused();
    const metrics = await page.locator(".auth-panel").evaluate((panel) => ({
      left: panel.getBoundingClientRect().left,
      right: panel.getBoundingClientRect().right,
      viewport: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(metrics.left).toBeGreaterThanOrEqual(0);
    expect(metrics.right).toBeLessThanOrEqual(width);
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.viewport);
    await page.screenshot({
      path: testInfo.outputPath(`register-error-focus-${width}.png`),
      fullPage: true,
      animations: "disabled",
    });
  }
});
