import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import DailyMemorySettings from "../src/components/DailyMemorySettings.vue";
import { dailyMemoryRuntime } from "../src/core/memory/daily";
import { authState } from "../src/core/auth/session";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  scan: vi.fn(),
  dbAccount: "account-a",
}));
vi.mock("../src/core/memory/daily", async () => {
  const { reactive } = await import("vue");
  return {
    dailyMemoryRuntime: reactive({ running: false, revision: 0, error: "" }),
    getDailyMemorySettings: mocks.get,
    setDailyMemoryEnabled: mocks.set,
    scanDailyMemories: mocks.scan,
  };
});
vi.mock("../src/core/auth/session", async () => {
  const { reactive } = await import("vue");
  return {
    authState: reactive({
      status: "authenticated",
      user: { id: "account-a" },
      accessToken: "token-a",
    }),
  };
});
vi.mock("../src/data/db", () => ({
  activeAccountId: () => mocks.dbAccount,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}
let wrapper: VueWrapper | undefined;
const initial = { enabled: true, startedAt: 1 };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.get.mockResolvedValue({ ...initial });
  mocks.set.mockResolvedValue(undefined);
  mocks.scan.mockResolvedValue(undefined);
  mocks.dbAccount = "account-a";
  Object.assign(authState, {
    status: "authenticated",
    user: { id: "account-a" },
    accessToken: "token-a",
  });
  Object.assign(dailyMemoryRuntime, { running: false, revision: 0, error: "" });
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});
async function mounted() {
  wrapper = mount(DailyMemorySettings, { props: { personaId: "persona-a" } });
  await flushPromises();
  return wrapper;
}

describe("每日自动记忆设置", () => {
  it("展示默认开启、零点归档与关闭补写，并展示最近归档日期", async () => {
    mocks.get.mockResolvedValue({
      ...initial,
      lastWrittenDate: "2026-11-11",
      lastWrittenAt: 100,
    });
    const view = await mounted();
    expect(view.get<HTMLInputElement>('[role="switch"]').element.checked).toBe(
      true,
    );
    expect(view.text()).toContain("每天 0 点根据已保存的聊天");
    expect(view.text()).toContain("下次打开自动补写");
    expect(view.text()).toContain("消耗服务额度");
    expect(view.text()).toContain("最近写入：2026-11-11");
    expect(view.emitted("written")).toHaveLength(1);
  });

  it("关闭开关持久化当前伙伴设置，保留已有记忆状态", async () => {
    const view = await mounted();
    mocks.get.mockResolvedValue({ ...initial, enabled: false });
    await view.get('[role="switch"]').setValue(false);
    await flushPromises();
    expect(mocks.set).toHaveBeenCalledWith("persona-a", false);
    expect(view.get<HTMLInputElement>('[role="switch"]').element.checked).toBe(
      false,
    );
    expect(view.text()).toContain("已有记忆会保留");
    expect(mocks.scan).not.toHaveBeenCalled();
  });

  it("开关保存失败保留原值与失败提示，不被后台刷新清掉", async () => {
    const view = await mounted();
    mocks.set.mockRejectedValue(new Error("设置未保存"));
    await view.get('[role="switch"]').setValue(false);
    await flushPromises();
    expect(view.get<HTMLInputElement>('[role="switch"]').element.checked).toBe(
      true,
    );
    expect(view.get('[role="alert"]').text()).toContain("设置未保存");
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });

  it("设置读取失败可重试读取，补写失败保留错误供再次重试", async () => {
    mocks.get.mockRejectedValueOnce(new Error("无法读取"));
    const view = await mounted();
    expect(view.get("button").text()).toBe("重试读取");
    mocks.get.mockResolvedValue({ ...initial, error: "待补写" });
    await view.get("button").trigger("click");
    await flushPromises();
    expect(view.get("button").text()).toBe("重试补写");
    mocks.scan.mockRejectedValue(new Error("补写暂时失败"));
    await view.get("button").trigger("click");
    await flushPromises();
    expect(view.get('[role="alert"]').text()).toContain("补写暂时失败");
    expect(view.get("button").attributes("disabled")).toBeUndefined();
  });

  it("失败后可重试已结束日期的补写，并通知编辑页刷新记忆", async () => {
    mocks.get.mockResolvedValue({ ...initial, error: "网络暂时不可用" });
    const view = await mounted();
    expect(view.get('[role="alert"]').text()).toContain("网络暂时不可用");
    mocks.get.mockResolvedValue({
      ...initial,
      lastWrittenDate: "2026-11-11",
      lastWrittenAt: 100,
    });
    await view.get("button").trigger("click");
    await flushPromises();
    expect(mocks.scan).toHaveBeenCalledWith({ force: true });
    expect(view.emitted("written")).toBeDefined();
    expect(view.find('[role="alert"]').exists()).toBe(false);
    expect(view.text()).toContain("2026-11-11");
  });

  it("切换伙伴后忽略旧伙伴迟到的设置响应", async () => {
    const old = deferred<typeof initial>();
    mocks.get.mockReturnValueOnce(old.promise);
    wrapper = mount(DailyMemorySettings, { props: { personaId: "persona-a" } });
    mocks.get.mockResolvedValue({ ...initial, enabled: false });
    await wrapper.setProps({ personaId: "persona-b" });
    await flushPromises();
    old.resolve(initial);
    await flushPromises();
    expect(
      wrapper.get<HTMLInputElement>('[role="switch"]').element.checked,
    ).toBe(false);
    await wrapper.get('[role="switch"]').setValue(true);
    await flushPromises();
    expect(mocks.set).toHaveBeenCalledWith("persona-b", true);
  });

  it("保存开关期间切换伙伴，旧操作完成不覆盖新伙伴设置", async () => {
    const saving = deferred<void>();
    const view = await mounted();
    mocks.set.mockReturnValueOnce(saving.promise);
    await view.get('[role="switch"]').setValue(false);
    mocks.get.mockResolvedValue({ ...initial, enabled: false });
    await view.setProps({ personaId: "persona-b" });
    await flushPromises();
    saving.resolve();
    await flushPromises();
    expect(view.get<HTMLInputElement>('[role="switch"]').element.checked).toBe(
      false,
    );
    expect(mocks.get.mock.calls.map(([id]) => id)).toEqual([
      "persona-a",
      "persona-b",
    ]);
  });

  it("账号切换后旧账号的读取结果与写入通知不会进入新账号", async () => {
    const old = deferred<typeof initial & { lastWrittenAt: number }>();
    mocks.get.mockReturnValueOnce(old.promise);
    wrapper = mount(DailyMemorySettings, { props: { personaId: "persona-a" } });
    mocks.dbAccount = "account-b";
    mocks.get.mockResolvedValue({ ...initial, enabled: false });
    Object.assign(authState, {
      user: { id: "account-b" },
      accessToken: "token-b",
    });
    await flushPromises();
    old.resolve({ ...initial, lastWrittenAt: 100 });
    await flushPromises();
    expect(
      wrapper.get<HTMLInputElement>('[role="switch"]').element.checked,
    ).toBe(false);
    expect(wrapper.emitted("written")).toBeUndefined();
  });

  it("卸载后忽略迟到结果，预览页面不读取或写入配置", async () => {
    const old = deferred<typeof initial & { lastWrittenAt: number }>();
    mocks.get.mockReturnValueOnce(old.promise);
    const view = await mounted();
    view.unmount();
    wrapper = undefined;
    old.resolve({ ...initial, lastWrittenAt: 100 });
    await flushPromises();
    expect(view.emitted("written")).toBeUndefined();
    mocks.get.mockClear();
    wrapper = mount(DailyMemorySettings, {
      props: { personaId: "persona-a" },
      global: { provide: { "stellatalk:swipe-preview": true } },
    });
    await flushPromises();
    expect(mocks.get).not.toHaveBeenCalled();
    expect(wrapper.get('[role="switch"]').attributes("disabled")).toBeDefined();
  });
});
