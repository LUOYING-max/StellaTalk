import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import type { Router } from "vue-router";
import {
  getSystemNotificationPermission,
  getTaskNotificationStatus,
  requestSystemNotificationPermission,
  showTaskCompletionNotification,
  installTaskNotificationNavigation,
  showTaskTestNotification,
  openTaskNotificationSettings,
} from "../src/core/platform/notifications";

const nativeNotifications = vi.hoisted(() => ({
  getStatus: vi.fn(),
  sendMessage: vi.fn(),
  openSettings: vi.fn(),
  getLaunchConversation: vi.fn(),
  addListener: vi.fn(),
}));
const session = vi.hoisted(() => ({
  user: null,
  accessToken: null as string | null,
}));
vi.mock("../src/core/auth/session", () => ({ authState: session }));
vi.mock("@capacitor/app", () => ({
  App: {
    getState: vi.fn(async () => ({ isActive: false })),
    addListener: vi.fn(async () => ({ remove: vi.fn(async () => {}) })),
  },
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: vi.fn(),
    getPlatform: vi.fn(),
  },
  registerPlugin: () => nativeNotifications,
}));
vi.mock("@capacitor/local-notifications", () => ({
  LocalNotifications: {
    checkPermissions: vi.fn(),
    requestPermissions: vi.fn(),
    createChannel: vi.fn(),
    schedule: vi.fn(),
    addListener: vi.fn(),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
  vi.mocked(Capacitor.getPlatform).mockReturnValue("web");
  vi.mocked(LocalNotifications.createChannel).mockResolvedValue();
  vi.mocked(LocalNotifications.schedule).mockResolvedValue({
    notifications: [],
  });
  nativeNotifications.getStatus.mockResolvedValue({ enabled: true });
  nativeNotifications.sendMessage.mockResolvedValue({ shown: true });
  nativeNotifications.openSettings.mockResolvedValue({ opened: true });
  nativeNotifications.getLaunchConversation.mockResolvedValue({});
  nativeNotifications.addListener.mockResolvedValue({
    remove: vi.fn(async () => {}),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("跨平台系统通知", () => {
  it("应用前台不展示普通通知，等待权限期间返回前台也取消", async () => {
    const browserNotification = vi.fn();
    vi.stubGlobal(
      "Notification",
      Object.assign(browserNotification, { permission: "granted" }),
    );
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    expect(await showTaskCompletionNotification("聊天", "foreground")).toBe(
      false,
    );
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const pending = showTaskCompletionNotification("聊天", "returning");
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    expect(await pending).toBe(false);
    expect(browserNotification).not.toHaveBeenCalled();
    expect(await showTaskTestNotification()).toBe(true);
  });
  it("权限查询期间用户已读或退出账号时撤销等待中的通知", async () => {
    const browserNotification = vi.fn();
    vi.stubGlobal(
      "Notification",
      Object.assign(browserNotification, { permission: "granted" }),
    );
    let unread = true;
    const pendingRead = showTaskCompletionNotification(
      "聊天回复",
      "read-during-permission",
      "chat-a",
      undefined,
      () => unread,
    );
    unread = false;
    expect(await pendingRead).toBe(false);
    const token = session.accessToken;
    try {
      const pendingAccount = showTaskCompletionNotification(
        "聊天回复",
        "logout-during-permission",
        "chat-a",
      );
      session.accessToken = "another-session";
      expect(await pendingAccount).toBe(false);
      expect(browserNotification).not.toHaveBeenCalled();
    } finally {
      session.accessToken = token;
    }
  });

  it.each([true, false])(
    "Android 单独报告频道横幅能力 %s",
    async (headsUpEnabled) => {
      vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
      vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
      vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({
        display: "granted",
      });
      nativeNotifications.getStatus.mockResolvedValue({
        enabled: true,
        headsUpEnabled,
      });
      expect(await getTaskNotificationStatus()).toEqual({
        permission: "granted",
        headsUpEnabled,
      });
      expect(LocalNotifications.requestPermissions).not.toHaveBeenCalled();
    },
  );

  it("旧安装包缺少横幅字段时保留未知状态，不误报可弹窗", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
    vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({
      display: "granted",
    });
    expect(await getTaskNotificationStatus()).toEqual({
      permission: "granted",
    });
  });

  it("两次读取之间撤销通知不误报已授权或可弹窗", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
    vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({
      display: "granted",
    });
    nativeNotifications.getStatus
      .mockResolvedValueOnce({ enabled: true, headsUpEnabled: true })
      .mockResolvedValueOnce({ enabled: false, headsUpEnabled: true });
    expect(await getTaskNotificationStatus()).toEqual({
      permission: "denied",
      headsUpEnabled: false,
    });
  });

  it("浏览器继续使用原生 Notification 权限和任务标签", async () => {
    const browserNotification = vi.fn();
    const requestPermission = vi.fn().mockResolvedValue("granted");
    vi.stubGlobal(
      "Notification",
      Object.assign(browserNotification, {
        permission: "granted",
        requestPermission,
      }),
    );
    expect(await getSystemNotificationPermission()).toBe("granted");
    expect(await requestSystemNotificationPermission()).toBe("granted");
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(await showTaskCompletionNotification("晨间计划", "run-1")).toBe(
      true,
    );
    expect(browserNotification).toHaveBeenCalledWith("樱绊 · 任务完成", {
      body: "「晨间计划」已完成，点击查看对话。",
      tag: "run-1",
    });
    expect(LocalNotifications.checkPermissions).not.toHaveBeenCalled();
    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
  });

  it("浏览器拒绝权限或不支持时不发送通知", async () => {
    const browserNotification = vi.fn();
    vi.stubGlobal(
      "Notification",
      Object.assign(browserNotification, { permission: "denied" }),
    );
    expect(await showTaskCompletionNotification("晨间计划", "run-1")).toBe(
      false,
    );
    expect(browserNotification).not.toHaveBeenCalled();
    vi.stubGlobal("Notification", undefined);
    expect(await getSystemNotificationPermission()).toBe("unsupported");
    expect(await requestSystemNotificationPermission()).toBe("unsupported");
    expect(await showTaskCompletionNotification("晨间计划", "run-1")).toBe(
      false,
    );
  });

  it("Android 即使没有 Web Notification 也可申请系统权限", async () => {
    vi.stubGlobal("Notification", undefined);
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
    vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({
      display: "prompt-with-rationale",
    });
    vi.mocked(LocalNotifications.requestPermissions).mockResolvedValue({
      display: "granted",
    });
    expect(await getSystemNotificationPermission()).toBe("default");
    expect(await requestSystemNotificationPermission()).toBe("granted");
    expect(LocalNotifications.requestPermissions).toHaveBeenCalledOnce();
    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
  });

  it("已授权 Android 权限不再重复申请，即时通知使用合法整数 ID", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
    vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({
      display: "granted",
    });
    expect(await requestSystemNotificationPermission()).toBe("granted");
    expect(LocalNotifications.requestPermissions).not.toHaveBeenCalled();
    expect(
      await showTaskCompletionNotification(
        "每周复盘",
        "42ff806a-abcd-1234",
        "private-1",
      ),
    ).toBe(true);
    expect(nativeNotifications.getStatus).toHaveBeenCalled();
    const notification = nativeNotifications.sendMessage.mock.calls[0]![0];
    expect(notification.id).toBeGreaterThan(0);
    expect(notification.id).toBeLessThanOrEqual(2147483647);
    expect(Number.isInteger(notification.id)).toBe(true);
    expect(notification).toMatchObject({
      title: "樱绊 · 任务完成",
      body: "「每周复盘」已完成，点击查看对话。",
      conversationId: "private-1",
    });
    expect(notification).not.toHaveProperty("schedule");
    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
    expect(LocalNotifications.createChannel).not.toHaveBeenCalled();
  });

  it("Android 拒绝权限时不显示通知，也不自动弹权限框", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({
      display: "denied",
    });
    expect(await showTaskCompletionNotification("每周复盘", "run-1")).toBe(
      false,
    );
    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
    expect(LocalNotifications.requestPermissions).not.toHaveBeenCalled();
  });

  it("原生权限或通知插件失败均安全返回", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
    vi.mocked(LocalNotifications.checkPermissions).mockRejectedValueOnce(
      new Error("plugin unavailable"),
    );
    expect(await getSystemNotificationPermission()).toBe("unsupported");
    vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({
      display: "prompt",
    });
    vi.mocked(LocalNotifications.requestPermissions).mockRejectedValueOnce(
      new Error("permission unavailable"),
    );
    expect(await requestSystemNotificationPermission()).toBe("unsupported");
    vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({
      display: "granted",
    });
    nativeNotifications.sendMessage.mockRejectedValueOnce(
      new Error("notification failed"),
    );
    expect(await showTaskCompletionNotification("每周复盘", "run-1")).toBe(
      false,
    );
  });

  it("Android 聊天横幅使用对方头像名字正文，并为每条消息使用独立 ID", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
    vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({
      display: "granted",
    });
    const avatar = "data:image/png;base64,AAAA";
    const preview = {
      senderName: "  小星\n同学  ",
      content: "你好\n\u0000 今天怎么样？",
      avatar,
      conversationTitle: "同学群",
    };
    expect(
      await showTaskCompletionNotification(
        "放学问候",
        "run:reply-1",
        "group-1",
        preview,
      ),
    ).toBe(true);
    expect(
      await showTaskCompletionNotification(
        "放学问候",
        "run:reply-2",
        "group-1",
        preview,
      ),
    ).toBe(true);
    expect(nativeNotifications.sendMessage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        title: "小星 同学",
        senderName: "小星 同学",
        body: "你好 今天怎么样？",
        avatar,
        conversationId: "group-1",
        conversationTitle: "同学群",
      }),
    );
    const first = nativeNotifications.sendMessage.mock.calls[0]![0];
    const second = nativeNotifications.sendMessage.mock.calls[1]![0];
    expect(first.id).not.toBe(second.id);
    expect(first).not.toHaveProperty("extra");
    expect(LocalNotifications.requestPermissions).not.toHaveBeenCalled();
  });

  it("原生通知保留角色文字与 emoji 头像，拒绝路径和协议头像", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
    vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({
      display: "granted",
    });
    for (const avatar of ["🌸", "小星", "👩‍🚀"]) {
      expect(
        await showTaskCompletionNotification(
          "任务",
          `run:${avatar}`,
          undefined,
          { senderName: "星星", content: "你好", avatar },
        ),
      ).toBe(true);
      expect(nativeNotifications.sendMessage).toHaveBeenLastCalledWith(
        expect.objectContaining({ avatar }),
      );
    }
    for (const avatar of [
      "https://example.com/avatar",
      "file:avatar",
      "C:\\avatar.png",
      "/tmp/avatar.png",
      "data:image/svg+xml;base64,AAAA",
      "花".repeat(1001),
    ]) {
      await showTaskCompletionNotification("任务", `run:${avatar}`, undefined, {
        avatar,
      });
      expect(
        nativeNotifications.sendMessage.mock.lastCall![0],
      ).not.toHaveProperty("avatar");
    }
    await showTaskCompletionNotification("任务", "run:long-emoji", undefined, {
      avatar: "😀".repeat(20),
    });
    const limited = nativeNotifications.sendMessage.mock.lastCall![0]
      .avatar as string;
    expect(Array.from(limited)).toHaveLength(16);
    expect(limited).toBe(`${"😀".repeat(15)}…`);
  });

  it("浏览器文字头像不写入图片 icon", async () => {
    const browserNotification = vi.fn();
    vi.stubGlobal(
      "Notification",
      Object.assign(browserNotification, { permission: "granted" }),
    );
    expect(
      await showTaskCompletionNotification("任务", "run:emoji", undefined, {
        senderName: "小星",
        content: "你好",
        avatar: "🌸",
      }),
    ).toBe(true);
    expect(browserNotification).toHaveBeenCalledWith("小星", {
      body: "你好",
      tag: "run:emoji",
    });
  });

  it("预览有 Unicode 长度上限且不请求网络头像", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
    vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({
      display: "granted",
    });
    await showTaskCompletionNotification("任务", "run-1", undefined, {
      senderName: "😀".repeat(100),
      content: "😀".repeat(2000),
      avatar: "https://example.com/avatar.png",
    });
    const notification = nativeNotifications.sendMessage.mock.calls[0]![0];
    expect(Array.from(notification.title)).toHaveLength(80);
    expect(Array.from(notification.body)).toHaveLength(1500);
    expect(notification.body.endsWith("…")).toBe(true);
    expect(notification).not.toHaveProperty("avatar");
    await showTaskCompletionNotification("任务", "run-2", undefined, {
      avatar: `data:image/png;base64,${"A".repeat(2_800_001)}`,
    });
    expect(
      nativeNotifications.sendMessage.mock.calls[1]![0],
    ).not.toHaveProperty("avatar");
  });

  it("系统总开关或频道关闭时不会把 POST 授权误判为可通知", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
    vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({
      display: "granted",
    });
    vi.mocked(LocalNotifications.requestPermissions).mockResolvedValue({
      display: "granted",
    });
    nativeNotifications.getStatus.mockResolvedValue({ enabled: false });
    expect(await getSystemNotificationPermission()).toBe("denied");
    expect(await requestSystemNotificationPermission()).toBe("denied");
    expect(LocalNotifications.requestPermissions).toHaveBeenCalledOnce();
    expect(await showTaskCompletionNotification("任务", "run-1")).toBe(false);
    expect(nativeNotifications.sendMessage).not.toHaveBeenCalled();
    nativeNotifications.getStatus.mockRejectedValue(new Error("status failed"));
    expect(await getSystemNotificationPermission()).toBe("unsupported");
  });

  it("测试消息复用真实角色预览，设置入口安全处理失败", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
    vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({
      display: "granted",
    });
    const avatar = "data:image/png;base64,AAAA";
    expect(await showTaskTestNotification({ senderName: "小星", avatar })).toBe(
      true,
    );
    expect(nativeNotifications.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "小星",
        body: "这是一条聊天横幅测试消息。",
        avatar,
      }),
    );
    expect(
      nativeNotifications.sendMessage.mock.calls[0]![0],
    ).not.toHaveProperty("conversationId");
    nativeNotifications.sendMessage.mockResolvedValueOnce({ shown: false });
    expect(await showTaskTestNotification()).toBe(false);
    expect(await openTaskNotificationSettings()).toBe(true);
    nativeNotifications.openSettings.mockRejectedValueOnce(
      new Error("settings unavailable"),
    );
    expect(await openTaskNotificationSettings()).toBe(false);
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    expect(await openTaskNotificationSettings()).toBe(false);
  });

  it("iOS 保留本地通知并携带聊天正文", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("ios");
    vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({
      display: "granted",
    });
    expect(
      await showTaskCompletionNotification("任务", "run-1", "private-1", {
        senderName: "小星",
        content: "来聊天吧",
      }),
    ).toBe(true);
    expect(LocalNotifications.schedule).toHaveBeenCalledWith({
      notifications: [
        expect.objectContaining({
          title: "小星",
          body: "来聊天吧",
          extra: { conversationId: "private-1" },
        }),
      ],
    });
    expect(nativeNotifications.getStatus).not.toHaveBeenCalled();
    expect(nativeNotifications.sendMessage).not.toHaveBeenCalled();
  });

  it("系统下一次提醒支持冷启动和热启动进入任务页", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
    vi.mocked(LocalNotifications.addListener).mockResolvedValue({
      remove: vi.fn(async () => {}),
    });
    nativeNotifications.getLaunchConversation.mockResolvedValue({
      showTasks: true,
    });
    const push = vi.fn(async () => {});
    const stop = installTaskNotificationNavigation({
      push,
      isReady: async () => {},
    } as unknown as Router);
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/tasks"));
    expect(nativeNotifications.getLaunchConversation).toHaveBeenCalledOnce();

    const callback = nativeNotifications.addListener.mock.calls[0]![1];
    callback({ showTasks: true });
    await vi.waitFor(() => expect(push).toHaveBeenCalledTimes(2));
    expect(push).toHaveBeenLastCalledWith("/tasks");
    callback({ conversationId: "message-after-alarm" });
    await vi.waitFor(() =>
      expect(push).toHaveBeenLastCalledWith("/chats/message-after-alarm"),
    );
    stop();
    callback({ showTasks: true });
    await Promise.resolve();
    expect(push).toHaveBeenCalledTimes(3);
  });

  it.each(["cold", "hot"])(
    "任务入口 %s 等待路由就绪，等待中销毁则放弃跳转",
    async (launch) => {
      vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
      vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
      vi.mocked(LocalNotifications.addListener).mockResolvedValue({
        remove: vi.fn(async () => {}),
      });
      nativeNotifications.getLaunchConversation.mockResolvedValue(
        launch === "cold" ? { showTasks: true } : {},
      );
      let finishInitialRoute!: () => void;
      const initialRoute = new Promise<void>((resolve) => {
        finishInitialRoute = resolve;
      });
      const isReady = vi.fn(() => initialRoute);
      const push = vi.fn(async () => {});
      const stop = installTaskNotificationNavigation({
        push,
        isReady,
      } as unknown as Router);
      if (launch === "hot") {
        const callback = nativeNotifications.addListener.mock.calls[0]![1];
        callback({ showTasks: true });
      }
      await vi.waitFor(() => expect(isReady).toHaveBeenCalledOnce());
      expect(push).not.toHaveBeenCalled();
      stop();
      finishInitialRoute();
      await Promise.resolve();
      await Promise.resolve();
      expect(push).not.toHaveBeenCalled();
    },
  );

  it("导航销毁后才注册好监听时不消费原生启动动作", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
    vi.mocked(LocalNotifications.addListener).mockResolvedValue({
      remove: vi.fn(async () => {}),
    });
    const remove = vi.fn(async () => {});
    let finishListening!: (handle: { remove: typeof remove }) => void;
    nativeNotifications.addListener.mockReturnValueOnce(
      new Promise((resolve) => {
        finishListening = resolve;
      }),
    );
    nativeNotifications.getLaunchConversation.mockResolvedValue({
      showTasks: true,
    });
    const push = vi.fn(async () => {});
    const stop = installTaskNotificationNavigation({
      push,
      isReady: async () => {},
    } as unknown as Router);
    stop();
    finishListening({ remove });
    await vi.waitFor(() => expect(remove).toHaveBeenCalledOnce());
    expect(nativeNotifications.getLaunchConversation).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("聊天通知支持冷启动与热启动导航，销毁后不再跳转", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
    const remove = vi.fn(async () => {});
    nativeNotifications.addListener.mockResolvedValue({ remove });
    nativeNotifications.getLaunchConversation.mockResolvedValue({
      conversationId: "cold start",
    });
    vi.mocked(LocalNotifications.addListener).mockResolvedValue({
      remove: vi.fn(async () => {}),
    });
    const push = vi.fn(async () => {});
    const stop = installTaskNotificationNavigation({
      push,
      isReady: async () => {},
    } as unknown as Router);
    await vi.waitFor(() =>
      expect(push).toHaveBeenCalledWith("/chats/cold%20start"),
    );
    const callback = nativeNotifications.addListener.mock.calls[0]![1];
    callback({ conversationId: "hot-start" });
    await vi.waitFor(() =>
      expect(push).toHaveBeenCalledWith("/chats/hot-start"),
    );
    stop();
    callback({ conversationId: "after-dispose" });
    await vi.waitFor(() => expect(remove).toHaveBeenCalledOnce());
    expect(push).toHaveBeenCalledTimes(2);
  });

  it("冷启动点击等待首轮路由就绪，等待中销毁则不跳转", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Capacitor.getPlatform).mockReturnValue("android");
    vi.mocked(LocalNotifications.addListener).mockResolvedValue({
      remove: vi.fn(async () => {}),
    });
    nativeNotifications.getLaunchConversation.mockResolvedValue({
      conversationId: "cold-start",
    });
    let finishInitialRoute!: () => void;
    const initialRoute = new Promise<void>((resolve) => {
      finishInitialRoute = resolve;
    });
    const isReady = vi.fn(() => initialRoute);
    const push = vi.fn(async () => {});
    const stop = installTaskNotificationNavigation({
      push,
      isReady,
    } as unknown as Router);
    await vi.waitFor(() => expect(isReady).toHaveBeenCalledOnce());
    expect(push).not.toHaveBeenCalled();
    finishInitialRoute();
    await vi.waitFor(() =>
      expect(push).toHaveBeenCalledWith("/chats/cold-start"),
    );
    stop();

    let finishDisposedRoute!: () => void;
    const disposedRoute = new Promise<void>((resolve) => {
      finishDisposedRoute = resolve;
    });
    const disposedReady = vi.fn(() => disposedRoute);
    const disposedPush = vi.fn(async () => {});
    const disposeBeforeReady = installTaskNotificationNavigation({
      push: disposedPush,
      isReady: disposedReady,
    } as unknown as Router);
    await vi.waitFor(() => expect(disposedReady).toHaveBeenCalledOnce());
    disposeBeforeReady();
    finishDisposedRoute();
    await Promise.resolve();
    await Promise.resolve();
    expect(disposedPush).not.toHaveBeenCalled();
  });

  it("点击 Android 任务通知打开复用的会话，并清理监听", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    const remove = vi.fn(async () => {});
    vi.mocked(LocalNotifications.addListener).mockResolvedValue({ remove });
    const push = vi.fn(async () => {});
    const stop = installTaskNotificationNavigation({
      push,
      isReady: async () => {},
    } as unknown as Router);
    const callback = vi.mocked(LocalNotifications.addListener).mock
      .calls[0]![1];
    callback({
      notification: { extra: { conversationId: "private-1" } },
    } as never);
    await vi.waitFor(() =>
      expect(push).toHaveBeenCalledWith("/chats/private-1"),
    );
    stop();
    callback({
      notification: { extra: { conversationId: "private-2" } },
    } as never);
    await Promise.resolve();
    await Promise.resolve();
    expect(push).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledOnce();
  });
});
