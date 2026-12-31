import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "../src/data/models";
import {
  INCOMING_MESSAGE_EVENT,
  installIncomingMessageNotifications,
  type IncomingMessageEvent,
} from "../src/core/network/incoming-messages";

const runtime = vi.hoisted(() => ({
  account: "account-a" as string | undefined,
  token: "token-a" as string | null,
  reading: false,
  notify: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
}));
vi.mock("../src/data/db", () => ({ activeAccountId: () => runtime.account }));
vi.mock("../src/core/auth/session", () => ({
  authState: {
    get accessToken() {
      return runtime.token;
    },
  },
}));
vi.mock("../src/core/network/conversation-reading", () => ({
  isConversationBeingRead: () => runtime.reading,
}));
vi.mock("../src/core/platform/notifications", () => ({
  showTaskCompletionNotification: runtime.notify,
}));

const message: Message = {
  id: "reply-1",
  conversationId: "chat-a",
  senderType: "assistant",
  content: "这就来陪你。",
  status: "sent",
  createdAt: 1,
};
function receive(overrides: Partial<IncomingMessageEvent> = {}) {
  window.dispatchEvent(
    new CustomEvent(INCOMING_MESSAGE_EVENT, {
      detail: {
        accountId: "account-a",
        message: { ...message },
        sender: { name: "小星", avatar: "星" },
        ...overrides,
      },
    }),
  );
}
let stop: (() => void) | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  runtime.account = "account-a";
  runtime.token = "token-a";
  runtime.reading = false;
  stop = installIncomingMessageNotifications();
});
afterEach(() => stop?.());

describe("聊天回复即时系统提醒", () => {
  it("应用其他页面也保持前台静默，切后台不重放已处理消息", () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    receive();
    expect(runtime.notify).not.toHaveBeenCalled();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    receive();
    expect(runtime.notify).not.toHaveBeenCalled();
    receive({ message: { ...message, id: "background-new" } });
    expect(runtime.notify).toHaveBeenCalledOnce();
  });
  it("未在阅读时直接使用系统通知，重复完成事件只提醒一次", () => {
    receive({ conversationTitle: "朋友群" });
    receive();
    expect(runtime.notify).toHaveBeenCalledExactlyOnceWith(
      "新消息",
      expect.any(String),
      "chat-a",
      {
        senderName: "小星",
        avatar: "星",
        content: "这就来陪你。",
        conversationTitle: "朋友群",
      },
      expect.any(Function),
    );
  });

  it("当前正在阅读时静默，后续回到其他页面不会重放同一条提醒", () => {
    runtime.reading = true;
    receive();
    runtime.reading = false;
    receive();
    expect(runtime.notify).not.toHaveBeenCalled();
  });

  it.each([
    { status: "streaming" },
    { status: "failed" },
    { status: "cancelled" },
    { hidden: true },
    { senderType: "user" },
    { content: "" },
  ] as Partial<Message>[])("忽略非完整可见回复 %j", (override) => {
    receive({ message: { ...message, ...override } });
    expect(runtime.notify).not.toHaveBeenCalled();
  });

  it("纯图片回复展示附件类型，正文不暴露角色标记", () => {
    receive({
      message: {
        ...message,
        content: "",
        attachments: [
          {
            id: "image-1",
            name: "图",
            kind: "image",
            mimeType: "image/png",
            size: 42,
          },
        ],
      },
    });
    expect(runtime.notify.mock.calls[0]?.[3]).toMatchObject({
      content: "[图片]",
    });
    receive({
      message: {
        ...message,
        id: "reply-2",
        senderPersonaId: "p-a",
        content: "[角色:p-a]\n你好",
      },
    });
    expect(runtime.notify.mock.calls[1]?.[3]).toMatchObject({
      content: "你好",
    });
  });

  it("另一账号的回复不提醒，异步授权期间回到聊天或切换账号会撤销提醒", () => {
    receive({ accountId: "account-b" });
    expect(runtime.notify).not.toHaveBeenCalled();
    receive();
    const canShow = runtime.notify.mock
      .calls[0]?.[4] as unknown as () => boolean;
    expect(canShow()).toBe(true);
    runtime.reading = true;
    expect(canShow()).toBe(false);
    runtime.reading = false;
    runtime.token = "token-b";
    expect(canShow()).toBe(false);
    runtime.token = "token-a";
    runtime.account = "account-b";
    expect(canShow()).toBe(false);
  });

  it("服务销毁后待投递通知取消，后续完成事件不再提醒", () => {
    receive();
    const canShow = runtime.notify.mock
      .calls[0]?.[4] as unknown as () => boolean;
    stop?.();
    expect(canShow()).toBe(false);
    receive({ message: { ...message, id: "reply-2" } });
    expect(runtime.notify).toHaveBeenCalledOnce();
  });
});
