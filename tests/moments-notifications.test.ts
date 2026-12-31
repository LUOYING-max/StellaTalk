import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import type { Router } from "vue-router";
import {
  installTaskNotificationNavigation,
  showMomentNotification,
  systemNotificationId,
} from "../src/core/platform/notifications";

const auth = vi.hoisted(() => ({
  status: "authenticated",
  user: { id: "account-a" } as { id: string } | null,
  accessToken: "token-a" as string | null,
}));
const native = vi.hoisted(() => ({
  getStatus: vi.fn(),
  sendMessage: vi.fn(),
  getLaunchConversation: vi.fn(),
  addListener: vi.fn(),
}));
vi.mock("../src/core/auth/session", () => ({ authState: auth }));
vi.mock("@capacitor/app", () => ({
  App: {
    getState: vi.fn(async () => ({ isActive: false })),
    addListener: vi.fn(async () => ({ remove: vi.fn(async () => {}) })),
  },
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: vi.fn(), getPlatform: vi.fn() },
  registerPlugin: () => native,
}));
vi.mock("@capacitor/local-notifications", () => ({
  LocalNotifications: {
    checkPermissions: vi.fn(),
    requestPermissions: vi.fn(),
    schedule: vi.fn(),
    addListener: vi.fn(),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  auth.status = "authenticated";
  auth.user = { id: "account-a" };
  auth.accessToken = "token-a";
  vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
  vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
  vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({
    display: "granted",
  });
  vi.mocked(LocalNotifications.schedule).mockResolvedValue({
    notifications: [],
  });
  vi.mocked(LocalNotifications.addListener).mockResolvedValue({
    remove: vi.fn(async () => {}),
  });
  native.getStatus.mockResolvedValue({ enabled: true });
  native.sendMessage.mockResolvedValue({ shown: true });
  native.getLaunchConversation.mockResolvedValue({});
  native.addListener.mockResolvedValue({ remove: vi.fn(async () => {}) });
});
afterEach(() => vi.unstubAllGlobals());
const preview = { senderName: "汐汐", content: "今天的星光很美", avatar: "星" };

describe("动态系统通知", () => {
  it("前台不投递动态，权限查询期间返回前台也撤销", async () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    expect(await showMomentNotification("post-a", preview)).toBe(false);
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const pending = showMomentNotification("post-b", preview);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    expect(await pending).toBe(false);
    expect(native.sendMessage).not.toHaveBeenCalled();
  });
  it("每条动态使用账号与动态 ID 共同生成的原生卡片和详情链接", async () => {
    expect(await showMomentNotification("post-a", preview)).toBe(true);
    expect(native.sendMessage).toHaveBeenCalledWith({
      id: systemNotificationId("moments:account-a:post-a"),
      title: "汐汐 发布了新动态",
      body: preview.content,
      momentId: "post-a",
      momentAccountId: "account-a",
      senderName: "汐汐",
      avatar: "星",
    });
    await showMomentNotification("post-b", preview);
    expect(native.sendMessage.mock.calls[1]![0].id).not.toBe(
      native.sendMessage.mock.calls[0]![0].id,
    );
    auth.user = { id: "account-b" };
    await showMomentNotification("post-a", preview);
    expect(native.sendMessage.mock.calls[2]![0].id).toBe(
      systemNotificationId("moments:account-b:post-a"),
    );
    expect(LocalNotifications.requestPermissions).not.toHaveBeenCalled();
  });

  it.each(["account", "token", "logout"])(
    "权限查询期间 %s 变化后不向新会话投递旧账号动态",
    async (change) => {
      vi.mocked(LocalNotifications.checkPermissions).mockImplementationOnce(
        async () => {
          if (change === "account") auth.user = { id: "account-b" };
          else if (change === "token") auth.accessToken = "token-b";
          else auth.status = "anonymous";
          return { display: "granted" };
        },
      );
      expect(await showMomentNotification("post-a", preview)).toBe(false);
      expect(native.sendMessage).not.toHaveBeenCalled();
    },
  );

  it("未登录、权限被拒和实际通知投递失败均返回 false，且不自动申请权限", async () => {
    auth.status = "anonymous";
    expect(await showMomentNotification("post-a", preview)).toBe(false);
    expect(LocalNotifications.checkPermissions).not.toHaveBeenCalled();
    auth.status = "authenticated";
    vi.mocked(LocalNotifications.checkPermissions).mockResolvedValueOnce({
      display: "denied",
    });
    expect(await showMomentNotification("post-a", preview)).toBe(false);
    native.sendMessage.mockResolvedValueOnce({ shown: false });
    expect(await showMomentNotification("post-a", preview)).toBe(false);
    native.sendMessage.mockRejectedValueOnce(new Error("delivery failed"));
    expect(await showMomentNotification("post-a", preview)).toBe(false);
    expect(LocalNotifications.requestPermissions).not.toHaveBeenCalled();
  });

  it("iOS 本地通知保留动态详情参数", async () => {
    vi.mocked(Capacitor.getPlatform).mockReturnValue("ios");
    expect(await showMomentNotification("post-a", preview)).toBe(true);
    expect(LocalNotifications.schedule).toHaveBeenCalledWith({
      notifications: [
        {
          id: systemNotificationId("moments:account-a:post-a"),
          title: "汐汐 发布了新动态",
          body: preview.content,
          extra: { momentId: "post-a" },
        },
      ],
    });
  });

  it("浏览器通知按动态去重，点击可进入对应动态详情", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    const card = {
      onclick: undefined as (() => void) | undefined,
      close: vi.fn(),
    };
    const browserNotification = vi.fn(function () {
      return card;
    });
    vi.stubGlobal(
      "Notification",
      Object.assign(browserNotification, { permission: "granted" }),
    );
    const push = vi.fn(async () => {});
    const dispose = installTaskNotificationNavigation({
      isReady: async () => {},
      push,
    } as unknown as Router);
    vi.spyOn(window, "focus").mockImplementation(() => {
      vi.spyOn(document, "hidden", "get").mockReturnValue(false);
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await showMomentNotification("post-a", preview)).toBe(true);
    expect(browserNotification).toHaveBeenCalledWith("汐汐 发布了新动态", {
      body: preview.content,
      tag: "moments:account-a:post-a",
    });
    card.onclick?.();
    await vi.waitFor(() =>
      expect(push).toHaveBeenCalledWith("/moments/post-a"),
    );
    expect(card.close).toHaveBeenCalledOnce();
    push.mockClear();
    auth.user = { id: "account-b" };
    card.onclick?.();
    await Promise.resolve();
    expect(push).not.toHaveBeenCalled();
    dispose();
  });

  it("冷启动和热点击都等待路由就绪，销毁后不再跳转", async () => {
    let ready!: () => void;
    const readiness = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const push = vi.fn(async () => {});
    let onAction: ((event: { momentId: string }) => void) | undefined;
    native.addListener.mockImplementation(async (_event, listener) => {
      onAction = listener;
      return { remove: vi.fn() };
    });
    native.getLaunchConversation.mockResolvedValue({ momentId: "cold-post" });
    const dispose = installTaskNotificationNavigation({
      isReady: () => readiness,
      push,
    } as unknown as Router);
    await vi.waitFor(() =>
      expect(native.getLaunchConversation).toHaveBeenCalledOnce(),
    );
    expect(push).not.toHaveBeenCalled();
    ready();
    await vi.waitFor(() =>
      expect(push).toHaveBeenCalledWith("/moments/cold-post"),
    );
    onAction?.({ momentId: "hot-post" });
    await vi.waitFor(() =>
      expect(push).toHaveBeenCalledWith("/moments/hot-post"),
    );
    dispose();
    onAction?.({ momentId: "disposed-post" });
    await Promise.resolve();
    expect(push).toHaveBeenCalledTimes(2);
  });
});
