import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  finishOnboarding,
  hasSeenOnboarding,
  ONBOARDING_KEY_PREFIX,
  ONBOARDING_VERSION,
  onboardingState,
} from "../src/core/onboarding";

const keyFor = (accountId: string) =>
  ONBOARDING_KEY_PREFIX + encodeURIComponent(accountId);
const receipt = (
  accountId: string,
  overrides: Record<string, unknown> = {},
) => ({
  accountId,
  version: ONBOARDING_VERSION,
  status: "completed",
  finishedAt: "2026-11-14T08:00:00.000Z",
  ...overrides,
});

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  window.dispatchEvent(new StorageEvent("storage", { key: null }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("按账号和版本保存的新手引导", () => {
  it.each(["completed", "skipped"] as const)(
    "真实页面引导升级后，上版 .2 已 %s 的账号也重新展示",
    (status) => {
      localStorage.setItem(
        keyFor("old-tour"),
        JSON.stringify(
          receipt("old-tour", { version: "2026-11-14.2", status }),
        ),
      );
      expect(hasSeenOnboarding("old-tour")).toBe(false);
      finishOnboarding("old-tour", "completed");
      expect(hasSeenOnboarding("old-tour")).toBe(true);
    },
  );
  it.each(["completed", "skipped"] as const)(
    "本次更新让上版已 %s 的老账号也重新看到一次引导",
    (status) => {
      localStorage.setItem(
        keyFor("existing-account"),
        JSON.stringify(
          receipt("existing-account", { version: "2026-11-14.1", status }),
        ),
      );
      expect(hasSeenOnboarding("existing-account")).toBe(false);
      finishOnboarding("existing-account", "completed");
      expect(hasSeenOnboarding("existing-account")).toBe(true);
    },
  );

  it("新账号和缺失身份都不视为已经看过引导", () => {
    expect(hasSeenOnboarding()).toBe(false);
    expect(hasSeenOnboarding("account-a")).toBe(false);
    expect(localStorage.length).toBe(0);
  });

  it.each(["completed", "skipped"] as const)(
    "%s 后保存当前账号、版本和时间，并通知响应式读取方",
    (status) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-11-14T09:10:11.000Z"));
      const revision = onboardingState.revision;

      finishOnboarding("account-a", status);

      expect(JSON.parse(localStorage.getItem(keyFor("account-a"))!)).toEqual({
        accountId: "account-a",
        version: ONBOARDING_VERSION,
        status,
        finishedAt: "2026-11-14T09:10:11.000Z",
      });
      expect(hasSeenOnboarding("account-a")).toBe(true);
      expect(hasSeenOnboarding("account-b")).toBe(false);
      expect(onboardingState.revision).toBe(revision + 1);
    },
  );

  it("编码存储键并隔离不同账号", () => {
    const account = "用户/a:one@example.test";
    finishOnboarding(account, "skipped");

    expect(localStorage.getItem(keyFor(account))).not.toBeNull();
    expect(localStorage.getItem(ONBOARDING_KEY_PREFIX + account)).toBeNull();
    expect(hasSeenOnboarding(account)).toBe(true);
    expect(hasSeenOnboarding("用户/a:two@example.test")).toBe(false);
  });

  it.each([
    ["损坏的JSON", "{broken"],
    ["空值", "null"],
    ["数组", "[]"],
    ["其他账号", JSON.stringify(receipt("account-b"))],
    [
      "旧版本",
      JSON.stringify(receipt("account-a", { version: "old-version" })),
    ],
    ["未知状态", JSON.stringify(receipt("account-a", { status: "opened" }))],
    ["缺失状态", JSON.stringify(receipt("account-a", { status: undefined }))],
    [
      "无效时间",
      JSON.stringify(receipt("account-a", { finishedAt: "invalid" })),
    ],
    [
      "数字时间",
      JSON.stringify(receipt("account-a", { finishedAt: 1794643200000 })),
    ],
  ])("忽略%s并允许重新展示引导", (_label, raw) => {
    localStorage.setItem(keyFor("account-a"), raw);
    expect(() => hasSeenOnboarding("account-a")).not.toThrow();
    expect(hasSeenOnboarding("account-a")).toBe(false);
  });

  it.each(["", " ", " account-a", "account-a ", "a".repeat(513)])(
    "无效账号 %j 不会写入或更改版本状态",
    (accountId) => {
      const revision = onboardingState.revision;
      expect(hasSeenOnboarding(accountId)).toBe(false);
      expect(() => finishOnboarding(accountId, "completed")).toThrow();
      expect(localStorage.length).toBe(0);
      expect(onboardingState.revision).toBe(revision);
    },
  );

  it("存储写入失败时本会话仍记住跳过，不影响其他账号", () => {
    localStorage.setItem(keyFor("account-a"), "{broken");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });

    expect(() => finishOnboarding("account-a", "skipped")).not.toThrow();
    expect(hasSeenOnboarding("account-a")).toBe(true);
    expect(hasSeenOnboarding("account-b")).toBe(false);
    expect(localStorage.getItem(keyFor("account-a"))).toBe("{broken");
  });

  it("存储读写均被禁止时也可结束本次引导", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage denied", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage denied", "SecurityError");
    });

    expect(hasSeenOnboarding("account-a")).toBe(false);
    finishOnboarding("account-a", "completed");
    expect(hasSeenOnboarding("account-a")).toBe(true);
  });

  it("其他窗口更新或清空引导记录时清理会话回退状态并刷新读取方", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });
    finishOnboarding("account-a", "completed");
    const revision = onboardingState.revision;
    window.dispatchEvent(new StorageEvent("storage", { key: "unrelated-key" }));
    expect(onboardingState.revision).toBe(revision);
    expect(hasSeenOnboarding("account-a")).toBe(true);

    window.dispatchEvent(
      new StorageEvent("storage", { key: keyFor("account-a") }),
    );
    expect(onboardingState.revision).toBe(revision + 1);
    expect(hasSeenOnboarding("account-a")).toBe(false);

    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect(onboardingState.revision).toBe(revision + 2);
  });
});
