import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startAccountActivityReporting } from "../src/core/account/activity";

const account = vi.hoisted(() => ({
  authState: { status: "authenticated", accessToken: "local-account-token" },
  authenticatedAccountRequest: vi.fn(),
}));
vi.mock("../src/core/auth/session", () => account);
let stop: (() => void) | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  account.authState.status = "authenticated";
  account.authState.accessToken = "local-account-token";
  account.authenticatedAccountRequest.mockReset().mockResolvedValue(undefined);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("账号活跃上报", () => {
  it("仅发送无业务内容的心跳，并按可见状态节流", async () => {
    stop = startAccountActivityReporting();
    await Promise.resolve();
    expect(account.authenticatedAccountRequest).toHaveBeenCalledWith(
      "/me/activity",
      {
        method: "POST",
        signal: expect.any(AbortSignal),
      },
    );
    document.dispatchEvent(new Event("visibilitychange"));
    expect(account.authenticatedAccountRequest).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    document.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
    expect(account.authenticatedAccountRequest).toHaveBeenCalledTimes(2);
  });

  it("匿名或后台页面不发送心跳，恢复可见后才上报", async () => {
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    stop = startAccountActivityReporting();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(account.authenticatedAccountRequest).not.toHaveBeenCalled();
    visibility.mockReturnValue("visible");
    account.authState.status = "anonymous";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(account.authenticatedAccountRequest).not.toHaveBeenCalled();
    account.authState.status = "authenticated";
    document.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
    expect(account.authenticatedAccountRequest).toHaveBeenCalledTimes(1);
  });

  it("注销生命周期停止计时和监听，统计失败不向普通界面抛错", async () => {
    account.authenticatedAccountRequest.mockRejectedValue(
      new Error("statistics unavailable"),
    );
    stop = startAccountActivityReporting();
    await Promise.resolve();
    const signal = account.authenticatedAccountRequest.mock.calls[0][1]
      .signal as AbortSignal;
    stop();
    stop = undefined;
    expect(signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(account.authenticatedAccountRequest).toHaveBeenCalledTimes(1);
  });
});
