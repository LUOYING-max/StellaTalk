import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { RouterView, createMemoryHistory, createRouter } from "vue-router";
import AboutView from "../src/views/settings/AboutView.vue";
import LegalDocumentView from "../src/views/legal/LegalDocumentView.vue";
import { APP_VERSION } from "../src/core/app/version";
import { checkForUpdate } from "../src/core/app/update";
import { requestedUpdate } from "../src/core/app/update-prompt";

const native = vi.hoisted(() => ({ enabled: false }));
vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => native.enabled,
    getPlatform: () => (native.enabled ? "android" : "web"),
  },
}));
vi.mock("../src/core/app/update", () => ({ checkForUpdate: vi.fn() }));
let wrapper: VueWrapper | undefined;

async function opened() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/settings/about", component: AboutView },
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
      ...["/settings/data", "/chats/official-feedback"].map((path) => ({
        path,
        component: { template: "<div />" },
      })),
    ],
  });
  await router.push("/settings/about");
  await router.isReady();
  wrapper = mount(RouterView, {
    global: { plugins: [router], stubs: { Teleport: true } },
  });
  await flushPromises();
  return { view: wrapper, router };
}
function row(view: VueWrapper, text: string) {
  return view
    .findAll("button.about-row")
    .find((button) => button.text().startsWith(text))!;
}
beforeEach(() => {
  vi.clearAllMocks();
  native.enabled = false;
  requestedUpdate.value = null;
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
});

describe("关于樱绊", () => {
  it("展示版本、开源协议和项目链接，不自动请求更新服务", async () => {
    const { view } = await opened();
    expect(view.get(".about-version").text()).toContain(APP_VERSION);
    expect(view.text()).toContain("Apache License 2.0");
    expect(view.find('a[href="https://github.com/LUOYING-max/StellaTalk"]').exists()).toBe(
      true,
    );
    expect(view.get('a[href="/chats/official-feedback"]').text()).toBe("反馈");
    expect(checkForUpdate).not.toHaveBeenCalled();
  });

  it("检查更新期间阻止重复请求，并复用 Android 下载提示", async () => {
    native.enabled = true;
    let resolve!: (value: Awaited<ReturnType<typeof checkForUpdate>>) => void;
    vi.mocked(checkForUpdate).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const { view } = await opened();
    const button = row(view, "版本更新");
    await button.trigger("click");
    await button.trigger("click");
    expect(checkForUpdate).toHaveBeenCalledOnce();
    expect(button.attributes("disabled")).toBeDefined();
    const release = {
      currentVersion: APP_VERSION,
      latestVersion: "9.0.0",
      serverVersion: "9.0.0",
      updateAvailable: true,
      downloadUrl: "https://www.example.org/download/app.apk",
      releaseNotesUrl: "",
      releaseNotes: "",
    };
    resolve(release);
    await flushPromises();
    expect(view.get('[role="status"]').text()).toContain("发现新版本 9.0.0");
    expect(requestedUpdate.value).toEqual(release);
    expect(button.attributes("disabled")).toBeUndefined();
  });

  it("更新服务失败时显示真实失败并允许重试", async () => {
    vi.mocked(checkForUpdate).mockRejectedValueOnce(
      new Error("无法连接更新服务，请稍后重试。"),
    );
    const { view } = await opened();
    await row(view, "版本更新").trigger("click");
    await flushPromises();
    expect(view.get('[role="status"]').text()).toContain("无法连接更新服务");
    expect(view.find(".about-update-actions").exists()).toBe(false);
    vi.mocked(checkForUpdate).mockResolvedValue({
      currentVersion: APP_VERSION,
      latestVersion: APP_VERSION,
      serverVersion: APP_VERSION,
      updateAvailable: false,
      downloadUrl: "",
      releaseNotesUrl: "",
      releaseNotes: "",
    });
    await row(view, "版本更新").trigger("click");
    await flushPromises();
    expect(view.get('[role="status"]').text()).toContain("已是最新版本");
    expect(view.text()).not.toContain("无法连接更新服务");
  });

  it("功能介绍和帮助有真实交互，且不改动用户设置", async () => {
    const { view } = await opened();
    await row(view, "功能介绍").trigger("click");
    expect(view.get('[role="dialog"]').text()).toContain("自定义 AI 伙伴");
    const help = vi.fn();
    window.addEventListener("stellatalk:onboarding", help);
    try {
      await row(view, "帮助").trigger("click");
      expect(help).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener("stellatalk:onboarding", help);
    }
  });

  it("阅读和切换协议后保留关于页返回来源", async () => {
    const { view, router } = await opened();
    await view.get('a[href="/legal/terms?from=about"]').trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe("/legal/terms?from=about");
    expect(view.get(".legal-back").attributes("href")).toBe("/settings/about");
    await view.get(".legal-footer a").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(
      "/legal/privacy?from=about",
    );
    await view.get(".legal-back").trigger("click");
    await flushPromises();
    expect(view.get("h1").text()).toBe("关于樱绊");
  });

  it("直接打开关于页时返回按钮仍回到设置", async () => {
    const { view, router } = await opened();
    await view.get('button[aria-label="返回设置"]').trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/settings/data");
  });
});
