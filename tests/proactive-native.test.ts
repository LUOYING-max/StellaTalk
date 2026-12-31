import { beforeEach, describe, expect, it, vi } from "vitest";
import { Capacitor } from "@capacitor/core";
import {
  clearProactiveNative,
  markProactiveNativeSeen,
  proactiveNativeSupported,
  readProactiveNativeSeen,
  syncProactiveNative,
} from "../src/core/proactive/native";

// 实时推送相关用例暂缓，草稿见 docs/deferred-realtime-push。

const native = vi.hoisted(() => ({
  configure: vi.fn(async () => {}),
  clear: vi.fn(async () => {}),
  markSeen: vi.fn(async () => {}),
  getSeen: vi.fn(async (): Promise<{ ids: string[] }> => ({ ids: [] })),
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => true),
    getPlatform: vi.fn(() => "android"),
  },
  registerPlugin: (name: string) => {
    if (name !== "ProactiveInbox") throw new Error("Unexpected plugin");
    return native;
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
  vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
});

const options = {
  apiBaseUrl: "https://account.example/api/v1",
  userId: "account-a",
  accessToken: "test-session-not-a-secret",
  enabled: true,
};

describe("主动消息原生收件箱桥接", () => {
  it("Android 使用已鉴权的同一 API 与账号配置后台拉取", async () => {
    expect(proactiveNativeSupported()).toBe(true);
    await syncProactiveNative(options);
    expect(native.configure).toHaveBeenCalledWith(options);
    expect(native.clear).not.toHaveBeenCalled();
  });

  it("停用和退出时取消后台拉取而不保留旧配置", async () => {
    await syncProactiveNative({ ...options, enabled: false });
    expect(native.clear).toHaveBeenCalledOnce();
    expect(native.configure).not.toHaveBeenCalled();
    await clearProactiveNative();
    expect(native.clear).toHaveBeenCalledTimes(2);
  });

  it("前台处理过的 ID 同步给原生并限定账号和数量", async () => {
    const ids = Array.from({ length: 550 }, (_, index) => `message-${index}`);
    await markProactiveNativeSeen("account-a", ids);
    expect(native.markSeen).toHaveBeenCalledWith({
      userId: "account-a",
      ids: ids.slice(-500),
    });
    await markProactiveNativeSeen("account-a", []);
    expect(native.markSeen).toHaveBeenCalledOnce();
  });

  it("前台系统通知登记卡片 ID，退出账号时可由原生统一清理", async () => {
    await markProactiveNativeSeen(
      "account-a",
      ["message-a"],
      [17, 17, 0, -1, NaN, 2 ** 31, 29],
    );
    expect(native.markSeen).toHaveBeenCalledWith({
      userId: "account-a",
      ids: ["message-a"],
      notificationIds: [17, 29],
    });
  });

  it("原生处理过的 ID 按账号读取以免返回前台重复系统通知", async () => {
    native.getSeen.mockResolvedValueOnce({ ids: ["message-a", "message-b"] });
    expect(await readProactiveNativeSeen("account-a")).toEqual([
      "message-a",
      "message-b",
    ]);
    expect(native.getSeen).toHaveBeenCalledWith({ userId: "account-a" });
  });

  it.each(["web", "ios", "electron"])(
    "%s 不调用 Android 插件，也不声称拥有后台推送",
    async (platform) => {
      vi.mocked(Capacitor.getPlatform).mockReturnValue(platform);
      vi.mocked(Capacitor.isNativePlatform).mockReturnValue(platform !== "web");
      expect(proactiveNativeSupported()).toBe(false);
      await syncProactiveNative(options);
      await markProactiveNativeSeen("account-a", ["message"]);
      await clearProactiveNative();
      expect(await readProactiveNativeSeen("account-a")).toEqual([]);
      expect(native.configure).not.toHaveBeenCalled();
      expect(native.markSeen).not.toHaveBeenCalled();
      expect(native.clear).not.toHaveBeenCalled();
      expect(native.getSeen).not.toHaveBeenCalled();
    },
  );

  it("原生登记失败向上游报告，避免虚报已开启", async () => {
    native.configure.mockRejectedValueOnce(
      new Error("JobScheduler unavailable"),
    );
    await expect(syncProactiveNative(options)).rejects.toThrow(
      "JobScheduler unavailable",
    );
  });

  it("退出清理排在已开始的登记后，尚未开始的旧登记失效", async () => {
    let complete!: () => void;
    const unfinished = new Promise<void>((resolve) => {
      complete = resolve;
    });
    native.configure.mockReturnValueOnce(unfinished);
    const first = syncProactiveNative(options);
    await vi.waitFor(() => expect(native.configure).toHaveBeenCalledOnce());
    const stale = syncProactiveNative(options);
    const clear = clearProactiveNative();
    expect(native.clear).not.toHaveBeenCalled();
    complete();
    await Promise.all([first, stale, clear]);
    expect(native.configure).toHaveBeenCalledOnce();
    expect(native.clear).toHaveBeenCalledOnce();
    await syncProactiveNative({ ...options, userId: "account-b" });
    expect(native.configure).toHaveBeenCalledTimes(2);
  });
});
