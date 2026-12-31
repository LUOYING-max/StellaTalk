import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { authState } from "../src/core/auth/session";
import {
  feedbackState,
  feedbackSubmission,
  markFeedbackRead,
  normalizeFeedbackBody,
  openFeedbackThread,
  refreshFeedback,
  resetFeedback,
  sendFeedback,
  startFeedbackPolling,
  type FeedbackDetail,
  type FeedbackPage,
  type FeedbackThread,
} from "../src/core/feedback";

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../src/core/auth/session", async () => {
  const { reactive } = await import("vue");
  return {
    authState: reactive({
      status: "authenticated",
      user: { id: "account-a" },
      accessToken: "token-a",
    }),
    authenticatedAccountRequest: api.request,
  };
});
const thread: FeedbackThread = {
  id: "thread-a",
  userId: "account-a",
  username: "user",
  displayName: "用户",
  preview: "反馈",
  createdAt: "2026-11-14T10:00:00Z",
  updatedAt: "2026-11-14T10:00:00Z",
  lastSenderRole: "admin",
  messageCount: 2,
  unreadCount: 1,
  needsReply: false,
};
function page(unreadCount = 1, id = thread.id): FeedbackPage {
  return {
    items: [{ ...thread, id }],
    total: 1,
    page: 0,
    size: 20,
    totalPages: 1,
    unreadCount,
  };
}
function detail(id = thread.id): FeedbackDetail {
  return {
    thread: { ...thread, id },
    messages: [
      {
        id: "reply",
        sequence: 2,
        senderRole: "admin",
        body: "回复",
        createdAt: thread.updatedAt,
      },
    ],
    total: 2,
    page: 0,
    size: 50,
    totalPages: 1,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
let stop: (() => void) | undefined;
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  Object.assign(authState, {
    status: "authenticated",
    user: { id: "account-a" },
    accessToken: "token-a",
  });
  resetFeedback();
});
afterEach(() => {
  stop?.();
  stop = undefined;
  resetFeedback();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("反馈账号边界与发送重试", () => {
  it("切换账号或同账号更换令牌时丢弃旧列表响应", async () => {
    const old = deferred<{ data: FeedbackPage }>();
    api.request.mockReturnValueOnce(old.promise);
    const first = refreshFeedback();
    const signal = api.request.mock.calls[0]![1].signal as AbortSignal;
    Object.assign(authState, { accessToken: "token-new" });
    api.request.mockResolvedValueOnce({ data: page(0, "new-scope") });
    await refreshFeedback();
    old.resolve({ data: page(9, "old-scope") });
    await first;
    expect(signal.aborted).toBe(true);
    expect(feedbackState.result?.items[0]?.id).toBe("new-scope");
    expect(feedbackState.result?.unreadCount).toBe(0);
  });

  it("快速切换会话不让迟到的详情覆盖当前会话", async () => {
    const old = deferred<{ data: FeedbackDetail }>();
    api.request
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce({ data: detail("thread-b") });
    const first = openFeedbackThread("thread-a");
    await openFeedbackThread("thread-b");
    old.resolve({ data: detail("thread-a") });
    await first;
    expect(feedbackState.selectedId).toBe("thread-b");
    expect(feedbackState.detail?.thread.id).toBe("thread-b");
  });

  it("旧账号发送完成不能被新账号接受，也不影响新账号发送状态", async () => {
    const old = deferred<{ data: FeedbackDetail }>();
    api.request.mockReturnValueOnce(old.promise);
    const pending = sendFeedback({ clientRequestId: "id", body: "旧账号反馈" });
    Object.assign(authState, {
      user: { id: "account-b" },
      accessToken: "token-b",
    });
    resetFeedback();
    old.resolve({ data: detail() });
    expect(await pending).toBeUndefined();
    expect(feedbackState.result).toBeNull();
    expect(feedbackState.sending).toBe(false);
  });

  it("失败重试复用UUID，内容或会话变更使用新UUID，按Unicode字符限制正文", () => {
    const first = feedbackSubmission("  建议\r\n内容  ", "");
    expect(first.body).toBe("建议\n内容");
    expect(feedbackSubmission("建议\n内容", "", first)).toBe(first);
    expect(feedbackSubmission("新建议", "", first).clientRequestId).not.toBe(
      first.clientRequestId,
    );
    expect(
      feedbackSubmission("建议\n内容", "thread-a", first).clientRequestId,
    ).not.toBe(first.clientRequestId);
    expect(normalizeFeedbackBody("😀".repeat(4000))).toHaveLength(8000);
    expect(() => normalizeFeedbackBody("😀".repeat(4001))).toThrow("1–4000");
  });
});

describe("反馈已读与前台轮询", () => {
  it("已读只提交实际展示的序号，服务器确认后重新读取全局未读数", async () => {
    feedbackState.result = page(2);
    const ack = deferred<{ data: undefined }>();
    api.request
      .mockReturnValueOnce(ack.promise)
      .mockResolvedValueOnce({ data: page(1) });
    const first = markFeedbackRead("thread-a", 2);
    expect(markFeedbackRead("thread-a", 2)).toBe(first);
    expect(feedbackState.result?.unreadCount).toBe(2);
    expect(JSON.parse(api.request.mock.calls[0]![1].body)).toEqual({
      throughSequence: 2,
    });
    ack.resolve({ data: undefined });
    await first;
    expect(feedbackState.result?.unreadCount).toBe(1);
    await markFeedbackRead("thread-a", 2);
    expect(api.request).toHaveBeenCalledTimes(2);
  });

  it("已读失败保留徽标并提供可重试错误", async () => {
    feedbackState.result = page();
    api.request.mockRejectedValueOnce(new Error("网络中断"));
    await markFeedbackRead("thread-a", 2);
    expect(feedbackState.result.unreadCount).toBe(1);
    expect(feedbackState.readError).toBe("网络中断");
    api.request
      .mockResolvedValueOnce({ data: undefined })
      .mockResolvedValueOnce({ data: page(0) });
    await markFeedbackRead("thread-a", 2);
    expect(feedbackState.readError).toBe("");
    expect(feedbackState.result.unreadCount).toBe(0);
  });

  it("每30秒静默刷新，隐藏时停止，恢复前台立即刷新，注销同步清空缓存", async () => {
    vi.useFakeTimers();
    let hidden = false;
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() =>
      hidden ? "hidden" : "visible",
    );
    api.request.mockResolvedValue({ data: page() });
    const reset = vi.fn(),
      refreshDetail = vi.fn();
    stop = startFeedbackPolling(reset, refreshDetail);
    await flushPromises();
    expect(api.request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(api.request).toHaveBeenCalledTimes(2);
    hidden = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.request).toHaveBeenCalledTimes(2);
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();
    expect(api.request).toHaveBeenCalledTimes(3);
    Object.assign(authState, {
      status: "anonymous",
      user: null,
      accessToken: null,
    });
    expect(feedbackState.result).toBeNull();
    expect(feedbackState.selectedId).toBe("");
    expect(reset).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(api.request).toHaveBeenCalledTimes(3);
  });

  it("静默轮询失败保留已有记录和手动错误，成功重试才清除错误", async () => {
    feedbackState.result = page();
    feedbackState.error = "上次加载失败";
    api.request.mockRejectedValueOnce(new Error("轮询失败"));
    await refreshFeedback(0, true);
    expect(feedbackState.result.items).toHaveLength(1);
    expect(feedbackState.error).toBe("上次加载失败");
    api.request.mockResolvedValueOnce({ data: page() });
    await refreshFeedback();
    expect(feedbackState.error).toBe("");
  });
});
