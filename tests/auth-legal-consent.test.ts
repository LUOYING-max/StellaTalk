import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createMemoryHistory, createRouter, type Router } from "vue-router";
import AuthView from "../src/views/auth/AuthView.vue";
import {
  authState,
  loginAccount,
  registerAccount,
  verifyAccountEmail,
  type AccountUser,
} from "../src/core/auth/session";
import { recordLegalConsent } from "../src/core/legal/consent";

vi.mock("../src/core/auth/session", async () => {
  const { reactive } = await import("vue");
  return {
    authState: reactive({
      status: "anonymous",
      user: null,
      accessToken: null,
      bootstrapError: "",
    }),
    AuthApiError: class AuthApiError extends Error {
      constructor(
        message: string,
        readonly code = "AUTH_ERROR",
      ) {
        super(message);
      }
    },
    loginAccount: vi.fn(),
    registerAccount: vi.fn(),
    requestPasswordReset: vi.fn(),
    resendVerificationCode: vi.fn(),
    resetAccountPassword: vi.fn(),
    verifyAccountEmail: vi.fn(),
  };
});
vi.mock("../src/core/legal/consent", () => ({ recordLegalConsent: vi.fn() }));
const mutableAuth = authState as unknown as {
  status: string;
  user: { id: string } | null;
  accessToken: string | null;
};
let wrapper: VueWrapper | undefined;
let router: Router;
const draftKey = "stellatalk:auth:legal-draft:v1";
const user = { id: "actual-account-id", username: "example" } as AccountUser;

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  Object.assign(mutableAuth, {
    status: "anonymous",
    user: null,
    accessToken: null,
  });
  vi.mocked(loginAccount).mockImplementation(async () => {
    Object.assign(mutableAuth, {
      status: "authenticated",
      user,
      accessToken: "session-token",
    });
    return user;
  });
  vi.mocked(registerAccount).mockResolvedValue({ data: { message: "已发送" } });
  vi.mocked(verifyAccountEmail).mockResolvedValue({ data: { verified: true } });
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
});
async function opened(path = "/login") {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/login", component: AuthView },
      { path: "/chats", component: { template: "<div>聊天</div>" } },
      {
        path: "/legal/terms",
        component: { template: "<div>用户协议全文</div>" },
      },
      {
        path: "/legal/privacy",
        component: { template: "<div>隐私政策全文</div>" },
      },
    ],
  });
  await router.push(path);
  await router.isReady();
  wrapper = mount(AuthView, { global: { plugins: [router] } });
  await flushPromises();
  return wrapper;
}
function button(text: string) {
  return wrapper!.findAll("button").find((b) => b.text() === text)!;
}
async function loginInputs() {
  await wrapper!.get('[name="identifier"]').setValue("username@example.com");
  await wrapper!.get('[name="password"]').setValue("password-12345");
}
async function registrationInputs() {
  await button("新用户注册").trigger("click");
  await wrapper!.get('[name="username"]').setValue("星语小庭");
  await wrapper!.get('[name="email"]').setValue("test@example.com");
  await wrapper!.get('[name="new-password"]').setValue("password-12345");
  await wrapper!.get('[name="confirm-password"]').setValue("password-12345");
}

describe("登录与注册协议主动同意", () => {
  it("默认不勾选，直接提交登录也不调用登录API", async () => {
    const view = await opened();
    await loginInputs();
    expect(
      view.get<HTMLInputElement>('[type="checkbox"]').element.checked,
    ).toBe(false);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(loginAccount).not.toHaveBeenCalled();
    expect(view.get('[role="alert"]').text()).toContain("请先阅读并同意");
    expect(recordLegalConsent).not.toHaveBeenCalled();
  });
  it("注册未勾选时不能通过直接submit绕过", async () => {
    const view = await opened();
    await registrationInputs();
    await view.get("form").trigger("submit");
    expect(registerAccount).not.toHaveBeenCalled();
    expect(view.get('[role="alert"]').text()).toContain("用户协议");
  });
  it("主动勾选并登录成功后，只对返回且当前一致的真实账号ID记录同意", async () => {
    const view = await opened();
    await loginInputs();
    await view.get('[type="checkbox"]').setValue(true);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(loginAccount).toHaveBeenCalledWith(
      "username@example.com",
      "password-12345",
    );
    expect(recordLegalConsent).toHaveBeenCalledExactlyOnceWith(user.id);
    expect(recordLegalConsent).not.toHaveBeenCalledWith("username@example.com");
    expect(router.currentRoute.value.path).toBe("/chats");
  });
  it("当前账号与迟到的登录结果不同，不给当前账号错误记录同意", async () => {
    vi.mocked(loginAccount).mockImplementationOnce(async () => {
      Object.assign(mutableAuth, {
        status: "authenticated",
        user: { id: "other-account" },
      });
      return user;
    });
    const view = await opened();
    await loginInputs();
    await view.get('[type="checkbox"]').setValue(true);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(recordLegalConsent).not.toHaveBeenCalled();
  });
  it.each([
    ["?onboarding=1&next=https://example.test", "/chats?onboarding=1"],
    ["?onboarding=0", "/chats"],
    ["?onboarding", "/chats"],
    ["?onboarding=1&onboarding=1", "/chats"],
  ])("登录成功只保留有效重放标记 %s", async (query, destination) => {
    const view = await opened(`/login${query}`);
    await loginInputs();
    await view.get('[type="checkbox"]').setValue(true);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(destination);
    expect(recordLegalConsent).toHaveBeenCalledExactlyOnceWith(user.id);
  });
  it("登录、注册与验证的全文链接均保留重放标记且不转发其他参数", async () => {
    const view = await opened("/login?onboarding=1&next=https://example.test");
    const expectLegalLinks = () =>
      expect(
        view.findAll(".auth-consent a").map((link) => link.attributes("href")),
      ).toEqual([
        "/legal/terms?from=login&onboarding=1",
        "/legal/privacy?from=login&onboarding=1",
      ]);
    expectLegalLinks();
    await registrationInputs();
    expectLegalLinks();
    await view.get('[type="checkbox"]').setValue(true);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(view.get("h1").text()).toBe("验证邮箱");
    expectLegalLinks();
    await router.replace("/login?onboarding=1&onboarding=1");
    await flushPromises();
    expect(
      view.findAll(".auth-consent a").map((link) => link.attributes("href")),
    ).toEqual(["/legal/terms?from=login", "/legal/privacy?from=login"]);
  });
  it("修改登录账号或切换注册模式会取消先前勾选", async () => {
    const view = await opened();
    await loginInputs();
    await view.get('[type="checkbox"]').setValue(true);
    await view.get('[name="identifier"]').setValue("another@example.com");
    expect(
      view.get<HTMLInputElement>('[type="checkbox"]').element.checked,
    ).toBe(false);
    await view.get('[type="checkbox"]').setValue(true);
    await button("新用户注册").trigger("click");
    expect(
      view.get<HTMLInputElement>('[type="checkbox"]').element.checked,
    ).toBe(false);
  });
  it("两份协议是独立链接，点击链接不勾选，跳转只保存非敏感草稿", async () => {
    const view = await opened();
    await loginInputs();
    const links = view.findAll(".auth-consent a");
    expect(links.map((link) => link.attributes("href"))).toEqual([
      "/legal/terms?from=login",
      "/legal/privacy?from=login",
    ]);
    expect(links.every((link) => !link.element.closest("label"))).toBe(true);
    await links[0]!.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/legal/terms");
    expect(
      view.get<HTMLInputElement>('[type="checkbox"]').element.checked,
    ).toBe(false);
    const stored = sessionStorage.getItem(draftKey)!;
    expect(stored).toContain("username@example.com");
    expect(stored).not.toContain("password-12345");
    expect(stored).not.toContain("password");
    expect(stored).not.toContain("agreed");
    expect(view.get<HTMLInputElement>('[name="password"]').element.value).toBe(
      "",
    );
  });
  it("登录请求期间点击协议链接不触发导航或改写本次提交", async () => {
    let finishLogin!: (value: AccountUser) => void;
    vi.mocked(loginAccount).mockImplementationOnce(
      () => new Promise((resolve) => (finishLogin = resolve)),
    );
    const view = await opened();
    await loginInputs();
    await view.get('[type="checkbox"]').setValue(true);
    await view.get("form").trigger("submit");
    await view.get('.auth-consent a[href^="/legal/privacy"]').trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/login");
    expect(sessionStorage.getItem(draftKey)).toBeNull();
    expect(view.get<HTMLInputElement>('[name="password"]').element.value).toBe(
      "password-12345",
    );
    Object.assign(mutableAuth, {
      status: "authenticated",
      user,
      accessToken: "session-token",
    });
    finishLogin(user);
    await flushPromises();
    expect(recordLegalConsent).toHaveBeenCalledExactlyOnceWith(user.id);
    expect(router.currentRoute.value.path).toBe("/chats");
  });
  it("协议返回恢复账号草稿，密码与同意状态都保持清空", async () => {
    const view = await opened();
    await registrationInputs();
    await view.get('[type="checkbox"]').setValue(true);
    await view.get('.auth-consent a[href^="/legal/privacy"]').trigger("click");
    await flushPromises();
    view.unmount();
    wrapper = undefined;
    const returned = await opened();
    expect(returned.get("h1").text()).toBe("创建你的账号");
    expect(
      returned.get<HTMLInputElement>('[name="username"]').element.value,
    ).toBe("星语小庭");
    expect(returned.get<HTMLInputElement>('[name="email"]').element.value).toBe(
      "test@example.com",
    );
    expect(
      returned.get<HTMLInputElement>('[name="new-password"]').element.value,
    ).toBe("");
    expect(
      returned.get<HTMLInputElement>('[type="checkbox"]').element.checked,
    ).toBe(false);
    expect(sessionStorage.getItem(draftKey)).toBeNull();
  });
  it("注册进入邮箱验证保留本次主动同意，换邮箱则必须重新同意", async () => {
    const view = await opened();
    await registrationInputs();
    await view.get('[type="checkbox"]').setValue(true);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(view.get("h1").text()).toBe("验证邮箱");
    expect(
      view.get<HTMLInputElement>('[type="checkbox"]').element.checked,
    ).toBe(true);
    await view.get('[name="email"]').setValue("different@example.com");
    await view.get('[name="code"]').setValue("123456");
    expect(
      view.get<HTMLInputElement>('[type="checkbox"]').element.checked,
    ).toBe(false);
    await view.get("form").trigger("submit");
    expect(verifyAccountEmail).not.toHaveBeenCalled();
    await view.get('[type="checkbox"]').setValue(true);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(verifyAccountEmail).toHaveBeenCalledWith(
      "different@example.com",
      "123456",
    );
    expect(recordLegalConsent).not.toHaveBeenCalled();
    expect(view.get("h1").text()).toBe("樱绊永远都在");
    expect(
      view.get<HTMLInputElement>('[type="checkbox"]').element.checked,
    ).toBe(false);
  });
  it("验证页阅读协议返回后验证码与勾选清空，邮箱与验证模式恢复", async () => {
    const view = await opened();
    await registrationInputs();
    await view.get('[type="checkbox"]').setValue(true);
    await view.get("form").trigger("submit");
    await flushPromises();
    await view.get('[name="code"]').setValue("123456");
    await view.get('.auth-consent a[href^="/legal/terms"]').trigger("click");
    await flushPromises();
    view.unmount();
    wrapper = undefined;
    const returned = await opened();
    expect(returned.get("h1").text()).toBe("验证邮箱");
    expect(returned.get<HTMLInputElement>('[name="email"]').element.value).toBe(
      "test@example.com",
    );
    expect(returned.get<HTMLInputElement>('[name="code"]').element.value).toBe(
      "",
    );
    expect(
      returned.get<HTMLInputElement>('[type="checkbox"]').element.checked,
    ).toBe(false);
  });
  it("过期草稿不恢复，忘记密码流程不预先视为同意协议", async () => {
    sessionStorage.setItem(
      draftKey,
      JSON.stringify({
        mode: "register",
        username: "stale",
        identifier: "stale",
        email: "stale@example.com",
        savedAt: Date.now() - 16 * 60_000,
      }),
    );
    const view = await opened();
    expect(view.get("h1").text()).toBe("樱绊永远都在");
    expect(
      view.get<HTMLInputElement>('[name="identifier"]').element.value,
    ).toBe("");
    await button("忘记密码？").trigger("click");
    expect(view.get("h1").text()).toBe("重置密码");
    expect(view.find('[type="checkbox"]').exists()).toBe(false);
    expect(recordLegalConsent).not.toHaveBeenCalled();
  });
});
