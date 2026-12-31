import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  enabled: true,
  read: vi.fn<() => Promise<{ value?: unknown }>>(),
  write: vi.fn<(options: { value: string }) => Promise<void>>(),
  clear: vi.fn<() => Promise<void>>(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => native.enabled },
  registerPlugin: () => native,
}));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("VITE_ADMIN_STANDALONE", "true");
  native.enabled = true;
  native.read.mockReset().mockResolvedValue({});
  native.write.mockReset().mockResolvedValue(undefined);
  native.clear.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("独立后台原生设备会话存储", () => {
  it("仅通过原生加密桥读取、保存和清除不透明会话", async () => {
    const storage = await import("../src/admin/device-storage");
    const record = JSON.stringify({ refreshToken: "synthetic-device-token" });
    native.read.mockResolvedValue({ value: record });
    const localWrite = vi.spyOn(Storage.prototype, "setItem");
    try {
      expect(storage.isPersistentAdminApp).toBe(true);
      await expect(storage.readAdminDeviceSession()).resolves.toBe(record);
      await storage.writeAdminDeviceSession(record);
      expect(native.write).toHaveBeenCalledWith({ value: record });
      expect(localWrite).not.toHaveBeenCalled();
      await storage.clearAdminDeviceSession();
      expect(native.clear).toHaveBeenCalledOnce();
    } finally {
      localWrite.mockRestore();
    }
  });

  it.each([
    { label: "缺失值", value: undefined },
    { label: "非文本", value: 10 },
    { label: "空值", value: "" },
    { label: "超UTF-8字节限制", value: "樱".repeat(6000) },
  ])(
    "不恢复无效或超过16KiB的原生记录，清除损坏值：$label",
    async ({ value }) => {
      native.read.mockResolvedValue({ value });
      const storage = await import("../src/admin/device-storage");
      await expect(storage.readAdminDeviceSession()).resolves.toBeUndefined();
      expect(native.clear).toHaveBeenCalledTimes(value === undefined ? 0 : 1);
    },
  );

  it("按UTF-8字节限制写入，拒绝将超长会话传入原生桥", async () => {
    const storage = await import("../src/admin/device-storage");
    await expect(
      storage.writeAdminDeviceSession("樱".repeat(6000)),
    ).rejects.toThrow("后台登录信息无效");
    expect(native.write).not.toHaveBeenCalled();
  });

  it.each([
    { standalone: "false", isNative: true },
    { standalone: "true", isNative: false },
  ])("网页版和普通客户端不使用设备会话存储：%j", async (scenario) => {
    vi.stubEnv("VITE_ADMIN_STANDALONE", scenario.standalone);
    native.enabled = scenario.isNative;
    const storage = await import("../src/admin/device-storage");
    expect(storage.isPersistentAdminApp).toBe(false);
    await expect(storage.readAdminDeviceSession()).resolves.toBeUndefined();
    await storage.clearAdminDeviceSession();
    await expect(storage.writeAdminDeviceSession("record")).rejects.toThrow(
      "当前环境不支持保存后台登录",
    );
    expect(native.read).not.toHaveBeenCalled();
    expect(native.write).not.toHaveBeenCalled();
    expect(native.clear).not.toHaveBeenCalled();
  });
});
