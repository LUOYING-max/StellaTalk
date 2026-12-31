import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { RouterView, createMemoryHistory, createRouter } from "vue-router";
import { authState } from "../src/core/auth/session";
import { LEGAL_DOCUMENTS } from "../src/core/legal/documents";
import LegalDocumentView from "../src/views/legal/LegalDocumentView.vue";
import LegalConsentView from "../src/views/legal/LegalConsentView.vue";

const mocks = vi.hoisted(() => ({ record: vi.fn(), logout: vi.fn() }));
vi.mock("../src/core/legal/consent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/core/legal/consent")>()),
  recordLegalConsent: mocks.record,
}));
vi.mock("../src/core/auth/session", async () => {
  const { reactive } = await import("vue");
  return {
    authState: reactive({
      status: "authenticated",
      user: { id: "account-a" },
      accessToken: "token-a",
    }),
    logoutAccount: mocks.logout,
  };
});

let wrapper: VueWrapper | undefined;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.record.mockReturnValue(undefined);
  mocks.logout.mockImplementation(async () => {
    Object.assign(authState, {
      status: "anonymous",
      user: null,
      accessToken: null,
    });
  });
  Object.assign(authState, {
    status: "authenticated",
    user: { id: "account-a" },
    accessToken: "token-a",
  });
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

async function opened(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: "/legal/terms",
        component: LegalDocumentView,
        meta: { legalDocument: "terms" },
      },
      {
        path: "/legal/privacy",
        component: LegalDocumentView,
        meta: { legalDocument: "privacy" },
      },
      { path: "/legal/consent", component: LegalConsentView },
      ...["/login", "/chats", "/settings/data"].map((route) => ({
        path: route,
        component: { template: "<div />" },
      })),
    ],
  });
  await router.push(path);
  await router.isReady();
  wrapper = mount(RouterView, { global: { plugins: [router] } });
  await flushPromises();
  return { view: wrapper, router };
}

describe("公开协议全文", () => {
  for (const kind of ["terms", "privacy"] as const) {
    it(`未登录也能完整阅读 ${kind} 文档与目录`, async () => {
      Object.assign(authState, {
        status: "anonymous",
        user: null,
        accessToken: null,
      });
      const { view } = await opened(`/legal/${kind}`);
      const document = LEGAL_DOCUMENTS[kind];
      expect(view.get("h1").text()).toBe(document.title);
      expect(view.text()).toContain(document.version);
      expect(view.text()).toContain(document.effectiveDate);
      expect(view.text()).toContain(document.summary);
      expect(view.findAll(".legal-section")).toHaveLength(
        document.sections.length,
      );
      for (const section of document.sections) {
        const content = view.get(`#legal-section-${section.id}`);
        expect(content.get("h2").text()).toBe(section.title);
        for (const paragraph of section.paragraphs)
          expect(content.text()).toContain(paragraph);
        for (const bullet of section.bullets ?? [])
          expect(content.text()).toContain(bullet);
        expect(
          view.get(`.legal-toc a[href="#legal-section-${section.id}"]`).text(),
        ).toBe(section.title);
      }
      expect(mocks.record).not.toHaveBeenCalled();
    });
  }

  it.each([
    ["", "/login", "返回登录"],
    ["?from=login", "/login", "返回登录"],
    ["?from=consent", "/legal/consent", "返回协议确认"],
    ["?from=settings", "/settings/data", "返回设置"],
    ["?from=https://example.test", "/login", "返回登录"],
    ["?from=/chats", "/login", "返回登录"],
    ["?from=consent&from=settings", "/login", "返回登录"],
    ["?from=login&onboarding=1&next=/tasks", "/login?onboarding=1", "返回登录"],
    [
      "?from=consent&onboarding=1",
      "/legal/consent?onboarding=1",
      "返回协议确认",
    ],
    ["?from=settings&onboarding=1", "/settings/data?onboarding=1", "返回设置"],
    [
      "?from=consent&onboarding=1&onboarding=1",
      "/legal/consent",
      "返回协议确认",
    ],
    ["?from=consent&onboarding=0", "/legal/consent", "返回协议确认"],
  ])("安全处理返回来源 %s", async (query, href, label) => {
    const { view } = await opened(`/legal/terms${query}`);
    expect(view.get(".legal-back").attributes("href")).toBe(href);
    expect(view.get(".legal-back").attributes("aria-label")).toBe(label);
  });

  it("目录定位到真实章节，并可保留来源切换全文", async () => {
    const { view, router } = await opened("/legal/terms?from=consent");
    const firstSection = LEGAL_DOCUMENTS.terms.sections[0]!;
    const scrollIntoView = vi.fn();
    Object.defineProperty(
      view.get(`#legal-section-${firstSection.id}`).element,
      "scrollIntoView",
      { configurable: true, value: scrollIntoView },
    );
    await view.get(".legal-toc a").trigger("click");
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: "start",
      behavior: "smooth",
    });
    await view.get(".legal-footer a").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(
      "/legal/privacy?from=consent",
    );
    expect(view.get("h1").text()).toBe(LEGAL_DOCUMENTS.privacy.title);
    expect(view.get(".legal-back").attributes("href")).toBe("/legal/consent");
    expect(mocks.record).not.toHaveBeenCalled();
  });
});

describe("已登录用户协议确认", () => {
  it("全文切换与返回后保留重放请求，重新勾选同意后带回聊天", async () => {
    const { view, router } = await opened(
      "/legal/consent?onboarding=1&next=https://example.test",
    );
    await view.get('input[type="checkbox"]').setValue(true);
    const links = view.findAll(".consent-documents a");
    expect(links.map((link) => link.attributes("href"))).toEqual([
      "/legal/terms?from=consent&onboarding=1",
      "/legal/privacy?from=consent&onboarding=1",
    ]);
    await links[0]!.trigger("click");
    await flushPromises();
    await view.get(".legal-footer a").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(
      "/legal/privacy?from=consent&onboarding=1",
    );
    await view.get(".legal-back").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(
      "/legal/consent?onboarding=1",
    );
    expect(
      view.get<HTMLInputElement>('input[type="checkbox"]').element.checked,
    ).toBe(false);
    expect(mocks.record).not.toHaveBeenCalled();
    await view.get('input[type="checkbox"]').setValue(true);
    await view.get(".consent-accept").trigger("click");
    await flushPromises();
    expect(mocks.record).toHaveBeenCalledExactlyOnceWith("account-a");
    expect(router.currentRoute.value.fullPath).toBe("/chats?onboarding=1");
  });

  it.each(["0", "", "1&onboarding=1"])(
    "确认及全文链接不传播无效或重复标记 %s",
    async (value) => {
      const { view, router } = await opened(
        `/legal/consent?onboarding=${value}`,
      );
      expect(
        view
          .findAll(".consent-documents a")
          .map((link) => link.attributes("href")),
      ).toEqual(["/legal/terms?from=consent", "/legal/privacy?from=consent"]);
      await view.get('input[type="checkbox"]').setValue(true);
      await view.get(".consent-accept").trigger("click");
      await flushPromises();
      expect(router.currentRoute.value.fullPath).toBe("/chats");
    },
  );

  it("首次进入不默认同意，必须明确勾选后才记录当前账号", async () => {
    const { view, router } = await opened("/legal/consent");
    const checkbox = view.get<HTMLInputElement>('input[type="checkbox"]');
    expect(checkbox.element.checked).toBe(false);
    expect(view.get(".consent-accept").attributes("disabled")).toBeDefined();
    await view.get(".consent-accept").trigger("click");
    expect(mocks.record).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe("/legal/consent");

    await checkbox.setValue(true);
    await view.get(".consent-accept").trigger("click");
    await flushPromises();
    expect(mocks.record).toHaveBeenCalledExactlyOnceWith("account-a");
    expect(router.currentRoute.value.path).toBe("/chats");
  });

  it("阅读全文不等于同意，返回确认页后需重新勾选", async () => {
    const { view, router } = await opened("/legal/consent");
    await view.get('input[type="checkbox"]').setValue(true);
    const links = view.findAll(".consent-documents a");
    expect(links.map((link) => link.attributes("href"))).toEqual([
      "/legal/terms?from=consent",
      "/legal/privacy?from=consent",
    ]);
    await links[0]!.trigger("click");
    await flushPromises();
    expect(view.get("h1").text()).toBe(LEGAL_DOCUMENTS.terms.title);
    expect(mocks.record).not.toHaveBeenCalled();
    await view.get(".legal-back").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/legal/consent");
    expect(
      view.get<HTMLInputElement>('input[type="checkbox"]').element.checked,
    ).toBe(false);
    expect(view.get(".consent-accept").attributes("disabled")).toBeDefined();
  });

  it("切换账号或令牌时清除旧勾选，记录实际新账号", async () => {
    const { view } = await opened("/legal/consent");
    await view.get('input[type="checkbox"]').setValue(true);
    Object.assign(authState, {
      user: { id: "account-b" },
      accessToken: "token-b",
    });
    await flushPromises();
    expect(
      view.get<HTMLInputElement>('input[type="checkbox"]').element.checked,
    ).toBe(false);
    await view.get('input[type="checkbox"]').setValue(true);
    await view.get(".consent-accept").trigger("click");
    await flushPromises();
    expect(mocks.record).toHaveBeenCalledExactlyOnceWith("account-b");
  });

  it("旧账号迟到的保存结果不能让新账号绕过确认", async () => {
    const pending = deferred();
    mocks.record.mockReturnValueOnce(pending.promise);
    const { view, router } = await opened("/legal/consent");
    await view.get('input[type="checkbox"]').setValue(true);
    await view.get(".consent-accept").trigger("click");
    Object.assign(authState, {
      user: { id: "account-b" },
      accessToken: "token-b",
    });
    await flushPromises();
    pending.resolve();
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/legal/consent");
    expect(
      view.get<HTMLInputElement>('input[type="checkbox"]').element.checked,
    ).toBe(false);
    expect(mocks.record).toHaveBeenCalledExactlyOnceWith("account-a");
  });

  it("保存失败保留确认页并允许重试", async () => {
    mocks.record.mockRejectedValueOnce(new Error("本地存储不可用"));
    const { view, router } = await opened("/legal/consent");
    await view.get('input[type="checkbox"]').setValue(true);
    await view.get(".consent-accept").trigger("click");
    await flushPromises();
    expect(view.get('[role="alert"]').text()).toContain("本地存储不可用");
    expect(router.currentRoute.value.path).toBe("/legal/consent");
    expect(view.get(".consent-accept").attributes("disabled")).toBeUndefined();
    await view.get(".consent-accept").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/chats");
  });

  it("退出登录不写入同意记录并清除重放请求", async () => {
    const { view, router } = await opened("/legal/consent?onboarding=1");
    await view.get(".consent-decline").trigger("click");
    await flushPromises();
    expect(mocks.logout).toHaveBeenCalledOnce();
    expect(mocks.record).not.toHaveBeenCalled();
    expect(router.currentRoute.value.fullPath).toBe("/login");
  });

  it("远端退出失败但本地令牌已清理时仍返回登录", async () => {
    mocks.logout.mockImplementation(async () => {
      Object.assign(authState, {
        status: "anonymous",
        user: null,
        accessToken: null,
      });
      throw new Error("远端服务不可用");
    });
    const { view, router } = await opened("/legal/consent");
    await view.get(".consent-decline").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/login");
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("未登录时不能记录协议确认", async () => {
    Object.assign(authState, {
      status: "anonymous",
      user: null,
      accessToken: null,
    });
    const { view } = await opened("/legal/consent");
    expect(
      view.get('input[type="checkbox"]').attributes("disabled"),
    ).toBeDefined();
    await view.get(".consent-accept").trigger("click");
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("离开确认页后不根据迟到的保存结果改变当前路由", async () => {
    const pending = deferred();
    mocks.record.mockReturnValueOnce(pending.promise);
    const { view, router } = await opened("/legal/consent");
    await view.get('input[type="checkbox"]').setValue(true);
    await view.get(".consent-accept").trigger("click");
    await router.push("/legal/privacy?from=consent");
    await flushPromises();
    pending.resolve();
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/legal/privacy");
  });
});
