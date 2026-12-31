import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminUpdatePrompt from "../src/admin/components/AdminUpdatePrompt.vue";
import {
  adminUpdateMessage,
  requestAdminUpdateCheck,
} from "../src/admin/update";

const state = vi.hoisted(() => ({
  check: vi.fn(),
  start: vi.fn(),
  cancel: vi.fn(),
  permission: vi.fn(),
  listeners: new Map<
    string,
    (event: { percent?: number; message?: string }) => void
  >(),
}));
vi.mock("../src/admin/update", async (original) => ({
  ...(await original<typeof import("../src/admin/update")>()),
  checkAdminUpdate: state.check,
}));
vi.mock("../src/core/platform/app-updater", () => ({
  isInAppUpdateSupported: () => true,
  beginApkUpdate: state.start,
  cancelApkUpdate: state.cancel,
  openInstallPermissionSettings: state.permission,
  onAppUpdaterEvent: vi.fn(async (name, callback) => {
    state.listeners.set(name, callback);
    return { remove: vi.fn(async () => state.listeners.delete(name)) };
  }),
}));
const result = () => ({
  currentVersion: "1.0.5",
  currentVersionCode: 6,
  updateAvailable: true,
  release: {
    schemaVersion: 1,
    packageName: "com.stellatalk.admin",
    version: "1.0.6",
    versionCode: 7,
    sha256: "a".repeat(64),
    size: 4_000_000,
    downloadUrl: "https://example.test/admin.apk",
    releaseNotes: "公告管理改进",
    publishedAt: "2026-11-15T01:00:00Z",
  },
});
let wrapper: VueWrapper | undefined;
function button(label: string) {
  const found = wrapper!
    .findAll("button")
    .find((item) => item.text() === label);
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-15T01:00:00Z"));
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  state.check.mockResolvedValue(result());
  state.start.mockResolvedValue({ state: "downloading" });
  state.cancel.mockResolvedValue(undefined);
  wrapper = mount(AdminUpdatePrompt, {
    global: {
      stubs: {
        AdminDialog: {
          props: ["title", "busy"],
          emits: ["close"],
          template:
            '<section><h2>{{ title }}</h2><slot/><slot name="footer"/><button @click="$emit(\'close\')">关闭弹窗</button></section>',
        },
      },
    },
  });
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  state.listeners.clear();
  vi.clearAllMocks();
  vi.useRealTimers();
});
async function detect() {
  await vi.advanceTimersByTimeAsync(600);
  await flushPromises();
}

describe("管理端更新弹窗", () => {
  it("启动发现新版，稍后不重复打扰，手动检查可再次唤起", async () => {
    await detect();
    expect(wrapper!.text()).toContain("管理端有新版本");
    await button("稍后提醒").trigger("click");
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await flushPromises();
    expect(wrapper!.find("h2").exists()).toBe(false);
    requestAdminUpdateCheck();
    await flushPromises();
    expect(wrapper!.text()).toContain("管理端有新版本");
  });
  it("安装请求携带独立管理端包名、递增版本码和完整校验值，校验失败可重试", async () => {
    await detect();
    await button("立即更新").trigger("click");
    await flushPromises();
    expect(state.start).toHaveBeenCalledWith(
      expect.objectContaining({
        packageName: "com.stellatalk.admin",
        version: "1.0.6",
        versionCode: 7,
        sha256: "a".repeat(64),
      }),
    );
    state.listeners.get("progress")!({ percent: 45 });
    await flushPromises();
    expect(wrapper!.text()).toContain("45%");
    state.listeners.get("failed")!({ message: "签名校验失败" });
    await flushPromises();
    expect(wrapper!.text()).toContain("签名校验失败");
    await button("重新下载").trigger("click");
    await flushPromises();
    state.listeners.get("completed")!({ percent: 100 });
    await flushPromises();
    expect(wrapper!.text()).toContain("安装包校验通过");
  });
  it("需要安装权限时可打开系统设置并继续更新", async () => {
    state.start.mockResolvedValueOnce({ state: "permissionRequired" });
    await detect();
    await button("立即更新").trigger("click");
    await flushPromises();
    await button("开启安装权限").trigger("click");
    expect(state.permission).toHaveBeenCalledOnce();
    await button("继续更新").trigger("click");
    await flushPromises();
    expect(state.start).toHaveBeenCalledTimes(2);
    await button("取消下载").trigger("click");
    await flushPromises();
    expect(state.cancel).toHaveBeenCalledOnce();
  });
  it("自动检查失败保持安静，手动检查显示原因并可恢复", async () => {
    state.check.mockRejectedValue(new Error("网络不可用"));
    await detect();
    expect(wrapper!.find("h2").exists()).toBe(false);
    expect(adminUpdateMessage.value).toBe("");
    requestAdminUpdateCheck();
    await flushPromises();
    expect(adminUpdateMessage.value).toBe("网络不可用");
    state.check.mockResolvedValue({ ...result(), updateAvailable: false });
    requestAdminUpdateCheck();
    await flushPromises();
    expect(adminUpdateMessage.value).toContain("最新管理端版本");
  });
  it("卸载组件后不显示正在返回的检查结果", async () => {
    let finish!: (value: ReturnType<typeof result>) => void;
    state.check.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await detect();
    wrapper!.unmount();
    wrapper = undefined;
    finish(result());
    await flushPromises();
    expect(state.start).not.toHaveBeenCalled();
  });
});
