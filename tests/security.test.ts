import { webcrypto } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { credentials } from "../src/core/security/credentials";

const platform = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
  set: vi.fn(async (_options: { ref: string; value: string }) => {}),
  get: vi.fn(
    async (_options: { ref: string }): Promise<{ value?: string }> => ({}),
  ),
  remove: vi.fn(async (_options: { ref: string }) => {}),
  clear: vi.fn(async () => {}),
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: platform.isNativePlatform },
  registerPlugin: () => ({
    set: platform.set,
    get: platform.get,
    remove: platform.remove,
    clear: platform.clear,
  }),
}));
const nativeValues = new Map<string, string>();
const DEVICE_KEY = "security:device-key:v1";

beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  vi.clearAllMocks();
  platform.isNativePlatform.mockReturnValue(false);
  nativeValues.clear();
  platform.set.mockImplementation(async ({ ref, value }) => {
    nativeValues.set(ref, value);
  });
  platform.get.mockImplementation(async ({ ref }) => ({
    value: nativeValues.get(ref),
  }));
  platform.remove.mockImplementation(async ({ ref }) => {
    nativeValues.delete(ref);
  });
  platform.clear.mockImplementation(async () => {
    nativeValues.clear();
  });
  await credentials.clear();
  localStorage.clear();
  sessionStorage.clear();
  await db.delete();
  await db.open();
});

afterAll(async () => {
  await credentials.clear();
  await db.delete();
  vi.unstubAllGlobals();
});

describe("自动恢复的本机加密凭据", () => {
  it("浏览器仅存 AES-GCM 密文及不可导出的设备 CryptoKey，重开自动恢复", async () => {
    await credentials.set("ref", "example-private-key");
    const record = (await db.credentials.get("ref"))!;
    const device = (await db.settings.get(DEVICE_KEY))!.value as CryptoKey;
    expect(record.algorithmVersion).toBe(2);
    expect(JSON.stringify(record)).not.toContain("example-private-key");
    expect(device.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("raw", device)).rejects.toThrow();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    credentials.lock();
    expect(credentials.has("ref")).toBe(false);
    await credentials.restore(["ref"]);
    expect(credentials.get("ref")).toBe("example-private-key");
    expect(credentials.status("ref")).toBe("ready");
  });

  it("每次保存生成不同 IV，密文不能换到另一个凭据标识", async () => {
    await credentials.set("ref", "private-key");
    const first = (await db.credentials.get("ref"))!;
    await credentials.set("ref", "private-key");
    const second = (await db.credentials.get("ref"))!;
    expect(first.iv).not.toBe(second.iv);
    expect(first.ciphertext).not.toBe(second.ciphertext);
    await db.credentials.put({ ...second, id: "other" });
    credentials.lock();
    const restored = await credentials.restore(["ref", "other"]);
    expect(restored.failedRefs).toContain("other");
    expect(credentials.get("ref")).toBe("private-key");
    expect(credentials.has("other")).toBe(false);
  });

  it("密文损坏只报告安全错误，不泄露 Key 或 WebCrypto 异常", async () => {
    await credentials.set("ref", "never-show-this-key");
    const record = (await db.credentials.get("ref"))!;
    const damaged = Uint8Array.from(atob(record.ciphertext), (c) =>
      c.charCodeAt(0),
    );
    damaged[0] = damaged[0]! ^ 1;
    await db.credentials.put({
      ...record,
      ciphertext: btoa(String.fromCharCode(...damaged)),
    });
    credentials.lock();
    await credentials.restore(["ref"]);
    expect(credentials.status("ref")).toBe("unavailable");
    expect(() => credentials.get("ref")).toThrow("重新输入");
    try {
      credentials.get("ref");
    } catch (cause) {
      expect(String(cause)).not.toMatch(/never-show-this-key|OperationError/);
    }
  });

  it("丢失设备密钥不静默恢复或覆盖密文，重新输入 Key 可以恢复", async () => {
    await credentials.set("ref", "old-secret");
    await db.settings.delete(DEVICE_KEY);
    credentials.lock();
    await credentials.restore(["ref"]);
    expect(credentials.has("ref")).toBe(false);
    expect(credentials.status("ref")).toBe("unavailable");
    expect(await db.credentials.get("ref")).toBeDefined();
    await credentials.set("ref", "replacement-secret");
    credentials.lock();
    await credentials.restore(["ref"]);
    expect(credentials.get("ref")).toBe("replacement-secret");
  });

  it("旧版口令密文提示只需重新输入一次，并由新保存替换", async () => {
    await db.credentials.put({
      id: "legacy",
      ciphertext: "old-passphrase-ciphertext",
      salt: "old-salt",
      iv: "old-iv",
      algorithmVersion: 1,
      kdfParams: { iterations: 310000, hash: "SHA-256" },
    });
    const restored = await credentials.restore(["legacy"]);
    expect(restored.legacyRefs).toContain("legacy");
    expect(credentials.status("legacy")).toBe("legacy");
    expect(() => credentials.get("legacy")).toThrow("重新输入一次");
    await credentials.set("legacy", "new-secret");
    expect(credentials.status("legacy")).toBe("ready");
    expect((await db.credentials.get("legacy"))?.algorithmVersion).toBe(2);
  });

  it("移除 Key 后自动恢复不会重新引入旧凭据", async () => {
    await credentials.set("ref", "private-key");
    await credentials.remove("ref");
    await credentials.restore(["ref"]);
    expect(credentials.has("ref")).toBe(false);
    expect(await credentials.isEncrypted("ref")).toBe(false);
    expect(credentials.status("ref")).toBe("missing");
  });

  it("仓库初始化自动恢复当前连接的 Key，无需页面口令操作", async () => {
    await repository.saveConnection({
      id: "auto-restore-connection",
      displayName: "自动恢复测试",
      providerType: "openai",
      baseUrl: "https://example.test/v1",
      apiKeyRef: "ref",
      defaultModel: "custom-model",
      enabled: true,
      requestTimeoutMs: 120000,
      maxRetries: 0,
      createdAt: 1,
      updatedAt: 1,
    });
    await credentials.set("ref", "auto-restore-secret");
    credentials.lock();
    await repository.initialize();
    expect(credentials.get("ref")).toBe("auto-restore-secret");
  });

  it("业务备份不包含 Key、密文或设备加密密钥", async () => {
    await repository.initialize();
    await credentials.set("ref", "secret-excluded-from-backup");
    const record = (await db.credentials.get("ref"))!;
    const backup = await repository.exportData();
    expect(backup).not.toContain("secret-excluded-from-backup");
    expect(backup).not.toContain(record.ciphertext);
    expect(backup).not.toContain(DEVICE_KEY);
    expect(backup).not.toContain("CryptoKey");
  });

  it("清空本地数据同时清除凭据密文与设备密钥，不能再次恢复", async () => {
    await credentials.set("ref", "private-key");
    await repository.clearAll();
    await credentials.restore(["ref"]);
    expect(credentials.has("ref")).toBe(false);
    expect(await db.credentials.count()).toBe(0);
    expect(await db.settings.get(DEVICE_KEY)).toBeUndefined();
  });

  it("空 Key 和无效引用在持久化之前拒绝", async () => {
    await expect(credentials.set("ref", " ")).rejects.toThrow("Key");
    await expect(credentials.set("", "private-key")).rejects.toThrow("标识");
    expect(await db.credentials.count()).toBe(0);
    expect(await db.settings.get(DEVICE_KEY)).toBeUndefined();
  });

  it("存储失败禁用凭据并隐藏底层错误，重新保存可恢复", async () => {
    vi.spyOn(db.credentials, "put").mockRejectedValueOnce(
      new Error("quota with secret details"),
    );
    await expect(credentials.set("ref", "secret-not-in-error")).rejects.toThrow(
      "存储更新失败",
    );
    expect(credentials.has("ref")).toBe(false);
    expect(() => credentials.get("ref")).toThrow("重新输入");
    await credentials.set("ref", "replacement-key");
    expect(credentials.get("ref")).toBe("replacement-key");
  });

  it("清空取消尚未持久化的保存，不允许迟到操作重新写入", async () => {
    const operation = credentials.set("ref", "private-key");
    const cleared = credentials.clear();
    await expect(operation).rejects.toThrow("已取消");
    await cleared;
    expect(credentials.has("ref")).toBe(false);
    expect(await db.credentials.count()).toBe(0);
    expect(await db.settings.get(DEVICE_KEY)).toBeUndefined();
  });
});

describe("Android 原生凭据桥接", () => {
  beforeEach(() => {
    platform.isNativePlatform.mockReturnValue(true);
  });

  it("Key 仅交给原生保险库，JS 数据库不保存副本；重开由原生自动恢复", async () => {
    await credentials.set("ref", "android-secret");
    expect(platform.set).toHaveBeenCalledWith({
      ref: "ref",
      value: "android-secret",
    });
    expect(await db.credentials.count()).toBe(0);
    expect(await db.settings.get(DEVICE_KEY)).toBeUndefined();
    credentials.lock();
    await credentials.restore(["ref"]);
    expect(platform.get).toHaveBeenCalledWith({ ref: "ref" });
    expect(credentials.get("ref")).toBe("android-secret");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("移除原生凭据同时清除内存与数据库旧密文", async () => {
    await credentials.set("ref", "android-secret");
    await credentials.remove("ref");
    expect(platform.remove).toHaveBeenCalledWith({ ref: "ref" });
    await credentials.restore(["ref"]);
    expect(credentials.has("ref")).toBe(false);
    expect(nativeValues.has("ref")).toBe(false);
  });

  it("清空原生保险库后不能通过旧 Key 引用恢复", async () => {
    await credentials.set("ref", "android-secret");
    await credentials.clear();
    expect(platform.clear).toHaveBeenCalledOnce();
    credentials.lock();
    await credentials.restore(["ref"]);
    expect(credentials.has("ref")).toBe(false);
  });

  it("原生存储失败不启用 Key，也不向错误信息注入密钥或底层异常", async () => {
    platform.set.mockRejectedValueOnce(
      new Error("native failure with sensitive details"),
    );
    await expect(credentials.set("ref", "android-secret")).rejects.toThrow(
      "存储更新失败",
    );
    expect(credentials.has("ref")).toBe(false);
    expect(() => credentials.get("ref")).toThrow("重新输入");
  });

  it("删除时正在返回的原生解密结果不会重新填回内存", async () => {
    await credentials.set("ref", "android-secret");
    credentials.lock();
    let deliver!: (value: { value?: string }) => void;
    platform.get.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deliver = resolve;
        }),
    );
    const restoring = credentials.restore(["ref"]);
    await vi.waitFor(() => expect(deliver).toBeTypeOf("function"));
    await credentials.remove("ref");
    deliver({ value: "android-secret" });
    await restoring;
    expect(credentials.has("ref")).toBe(false);
  });

  it("删除完成后才执行同一引用的新保存，旧删除不会擦除新 Key", async () => {
    await credentials.set("ref", "old-secret");
    let finishRemove!: () => void;
    platform.remove.mockImplementationOnce(async ({ ref }) => {
      await new Promise<void>((resolve) => {
        finishRemove = resolve;
      });
      nativeValues.delete(ref);
    });
    const removing = credentials.remove("ref");
    await vi.waitFor(() => expect(finishRemove).toBeTypeOf("function"));
    const saving = credentials.set("ref", "new-secret");
    finishRemove();
    await Promise.all([removing, saving]);
    credentials.lock();
    await credentials.restore(["ref"]);
    expect(credentials.get("ref")).toBe("new-secret");
  });

  it("清空等待正在执行的原生写入，迟到的密文不会在重开后复活", async () => {
    let finishSave!: () => void;
    platform.set.mockImplementationOnce(async ({ ref, value }) => {
      await new Promise<void>((resolve) => {
        finishSave = resolve;
      });
      nativeValues.set(ref, value);
    });
    const saving = credentials.set("ref", "late-secret");
    const rejected = expect(saving).rejects.toThrow("已取消");
    await vi.waitFor(() => expect(finishSave).toBeTypeOf("function"));
    const cleared = credentials.clear();
    await expect(credentials.set("other", "new-secret")).rejects.toThrow(
      "正在替换",
    );
    finishSave();
    await rejected;
    await cleared;
    credentials.lock();
    await credentials.restore(["ref"]);
    expect(credentials.has("ref")).toBe(false);
    expect(nativeValues.size).toBe(0);
  });
});
