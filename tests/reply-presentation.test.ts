import { afterEach, describe, expect, it, vi } from "vitest";
import type { Message } from "../src/data/models";
import {
  registerReplyPresenter,
  waitForReplyPresentation,
} from "../src/core/network/reply-presentation";

const identity = vi.hoisted(() => ({ account: "a", database: {} }));
vi.mock("../src/data/db", () => ({
  activeAccountId: () => identity.account,
  db: {
    messages: {
      get db() {
        return identity.database;
      },
    },
  },
}));
const message: Message = {
  id: "reply",
  conversationId: "chat",
  senderType: "assistant",
  content: "第一句。第二句。",
  status: "sent",
  createdAt: 1,
};
const disposers: (() => void)[] = [];
const pending = () => new Promise<void>(() => {});
function present(
  callback: Parameters<typeof registerReplyPresenter>[1],
  chat = "chat",
) {
  const dispose = registerReplyPresenter(chat, callback);
  disposers.push(dispose);
  return dispose;
}
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  identity.account = "a";
  identity.database = {};
  vi.restoreAllMocks();
});

describe("可见回复展示等待", () => {
  it("只等当前会话的当前账号，后台会话直接放行", async () => {
    const callback = vi.fn(pending);
    present(callback);
    await waitForReplyPresentation(
      { ...message, conversationId: "other" },
      new AbortController().signal,
    );
    expect(callback).not.toHaveBeenCalled();
    identity.account = "b";
    await waitForReplyPresentation(message, new AbortController().signal);
    expect(callback).not.toHaveBeenCalled();
  });
  it("完整展示之前占有当前轮，展示完成只释放一次", async () => {
    let release!: () => void;
    present(() => new Promise<void>((resolve) => (release = resolve)));
    const done = vi.fn();
    const waiting = waitForReplyPresentation(
      message,
      new AbortController().signal,
    ).then(done);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    release();
    await waiting;
    expect(done).toHaveBeenCalledOnce();
    expect(message.status).toBe("sent");
  });
  it.each(["stop", "route", "account", "database"])(
    "%s 立即释放并取消旧视图回调",
    async (action) => {
      let signal!: AbortSignal;
      const dispose = present((_message, current) => {
        signal = current;
        return pending();
      });
      const controller = new AbortController();
      const waiting = waitForReplyPresentation(message, controller.signal);
      await Promise.resolve();
      if (action === "stop") controller.abort();
      if (action === "route") dispose();
      if (action === "account") identity.account = "b";
      if (action === "database") identity.database = {};
      window.dispatchEvent(new Event("stellatalk:changed"));
      await waiting;
      expect(signal.aborted).toBe(true);
      expect(message.content).toBe("第一句。第二句。");
      expect(message.status).toBe("sent");
    },
  );
  it("视图回调异常不重试已保存回复，不阻塞后续发送", async () => {
    present(async () => {
      throw new Error("view detached");
    });
    await expect(
      waitForReplyPresentation(message, new AbortController().signal),
    ).resolves.toBeUndefined();
  });
  it("页面隐藏或者已经停止时不创建播放等待", async () => {
    const callback = vi.fn(pending);
    present(callback);
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    await waitForReplyPresentation(message, new AbortController().signal);
    hidden.mockRestore();
    const stopped = new AbortController();
    stopped.abort();
    await waitForReplyPresentation(message, stopped.signal);
    expect(callback).not.toHaveBeenCalled();
  });
});
