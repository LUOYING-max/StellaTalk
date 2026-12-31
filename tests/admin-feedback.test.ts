import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createMemoryHistory, createRouter, type Router } from "vue-router";
import FeedbackView from "../src/admin/views/FeedbackView.vue";
import { adminSession } from "../src/admin/session";
import type {
  AdminFeedbackDetail,
  AdminFeedbackThread,
} from "../src/admin/types";

const api = vi.hoisted(() => ({
  feedback: vi.fn(),
  feedbackDetail: vi.fn(),
  replyToFeedback: vi.fn(),
  prepareCover: vi.fn(),
}));
vi.mock("../src/admin/api", () => ({ adminApi: api }));
vi.mock("../src/core/media/cover", () => ({ prepareCover: api.prepareCover }));
vi.mock("../src/admin/session", async () => {
  const { reactive } = await import("vue");
  return {
    adminSession: reactive({
      status: "authenticated",
      identity: { id: "admin-a" },
    }),
  };
});
const thread: AdminFeedbackThread = {
  id: "thread-a",
  userId: "user-a",
  username: "alice",
  displayName: "小樱",
  preview: "希望增加功能",
  createdAt: "2026-11-14T10:00:00Z",
  updatedAt: "2026-11-14T10:00:00Z",
  lastSenderRole: "user",
  messageCount: 1,
  unreadCount: 0,
  needsReply: true,
};
const detail: AdminFeedbackDetail = {
  thread,
  messages: [
    {
      id: "message-a",
      sequence: 1,
      senderRole: "user",
      body: "<script>alert(1)</script> 希望增加功能",
      createdAt: thread.createdAt,
    },
  ],
  total: 1,
  page: 0,
  size: 50,
  totalPages: 1,
};
let wrapper: VueWrapper | undefined;
let router: Router;
async function inbox(path = "/feedback") {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: "/feedback", component: { template: "<div />" } }],
  });
  await router.push(path);
  wrapper = mount(FeedbackView, { global: { plugins: [router] } });
  await flushPromises();
  return wrapper;
}
async function mounted() {
  wrapper = await inbox();
  await wrapper.get(".feedback-inbox-item").trigger("click");
  await flushPromises();
  return wrapper;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(adminSession, {
    status: "authenticated",
    identity: { id: "admin-a" },
  });
  api.feedback.mockResolvedValue({
    items: [thread],
    total: 1,
    page: 0,
    size: 20,
    totalPages: 1,
    unreadCount: 0,
  });
  api.feedbackDetail.mockResolvedValue(detail);
  api.replyToFeedback.mockResolvedValue({
    id: "reply-a",
    sequence: 2,
    senderRole: "admin",
    body: "感谢建议",
    createdAt: thread.updatedAt,
  });
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.useRealTimers();
});

describe("后台反馈收件箱", () => {
  it("打开会话进入独立路由，返回收件箱后可再次打开并保留回复草稿", async () => {
    const view = await mounted();
    expect(router.currentRoute.value.fullPath).toBe(
      "/feedback?thread=thread-a",
    );
    expect(view.classes()).toContain("is-conversation");
    expect(view.get(".feedback-inbox-copy").text()).toContain("希望增加功能");
    await view.get("textarea").setValue("暂存的官方回复");
    await view.get('[aria-label="返回反馈收件箱"]').trigger("click");
    await vi.waitFor(() =>
      expect(router.currentRoute.value.fullPath).toBe("/feedback"),
    );
    await flushPromises();
    expect(view.find("textarea").exists()).toBe(false);
    expect(view.classes()).not.toContain("is-conversation");
    await view.get(".feedback-inbox-item").trigger("click");
    await flushPromises();
    expect((view.get("textarea").element as HTMLTextAreaElement).value).toBe(
      "暂存的官方回复",
    );
  });

  it("直达会话加载记录，顶部返回替换成收件箱，不回到后台主页", async () => {
    const view = await inbox("/feedback?thread=thread-a");
    expect(view.get('[aria-label="反馈消息记录"]').text()).toContain(
      "希望增加功能",
    );
    await view.get('[aria-label="返回反馈收件箱"]').trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe("/feedback");
    expect(view.find("textarea").exists()).toBe(false);
  });

  it("切换管理员后丢弃旧图片处理结果，不恢复旧会话附件", async () => {
    const view = await mounted();
    const old = deferred<string>();
    api.prepareCover.mockReturnValueOnce(old.promise);
    const input = view.get('input[type="file"]').element as HTMLInputElement;
    Object.defineProperty(input, "files", {
      value: [new File(["private"], "private.png", { type: "image/png" })],
    });
    input.dispatchEvent(new Event("change"));
    Object.assign(adminSession, { identity: { id: "admin-b" } });
    await flushPromises();
    old.resolve("data:image/png;base64,cHJpdmF0ZQ==");
    await flushPromises();
    await view.get(".feedback-inbox-item").trigger("click");
    await flushPromises();
    expect(view.find(".feedback-reply-draft").exists()).toBe(false);
    await view.get("textarea").setValue("当前管理员回复");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(api.replyToFeedback.mock.calls[0]![1].attachments).toBeUndefined();
  });

  it("显示用户和待回复状态，回复纯文本，失败保留内容且重试复用请求ID", async () => {
    const view = await mounted();
    expect(view.text()).toContain("小樱");
    expect(view.text()).toContain("@alice");
    expect(view.text()).toContain("待回复");
    expect(view.text()).toContain("<script>alert(1)</script>");
    expect(view.find("script").exists()).toBe(false);
    await view.get("textarea").setValue(" 感谢建议 ");
    api.replyToFeedback.mockRejectedValueOnce(new Error("回复暂未送达"));
    await view.get("form").trigger("submit");
    await flushPromises();
    expect((view.get("textarea").element as HTMLTextAreaElement).value).toBe(
      " 感谢建议 ",
    );
    expect(view.get('[role="alert"]').text()).toContain("回复暂未送达");
    const first = api.replyToFeedback.mock.calls[0]![1];
    expect(first.body).toBe("感谢建议");
    expect(first.clientRequestId).toMatch(/^[0-9a-f-]{36}$/);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(api.replyToFeedback.mock.calls[1]![1]).toEqual(first);
    expect((view.get("textarea").element as HTMLTextAreaElement).value).toBe(
      "",
    );
    expect(view.get('[role="status"]').text()).toContain("回复已发送");
  });

  it("切换管理员时清空回复草稿并丢弃旧详情", async () => {
    const view = await mounted();
    await view.get("textarea").setValue("管理员A草稿");
    const old = deferred<AdminFeedbackDetail>();
    api.feedbackDetail.mockReturnValueOnce(old.promise);
    await view.get(".feedback-page-heading button").trigger("click");
    const signal = api.feedbackDetail.mock.calls.at(-1)![2] as AbortSignal;
    Object.assign(adminSession, { identity: { id: "admin-b" } });
    await flushPromises();
    old.resolve({
      ...detail,
      messages: [{ ...detail.messages[0]!, body: "旧管理员响应" }],
    });
    await flushPromises();
    expect(signal.aborted).toBe(true);
    expect(view.text()).not.toContain("旧管理员响应");
    await view.get(".feedback-inbox-item").trigger("click");
    await flushPromises();
    expect((view.get("textarea").element as HTMLTextAreaElement).value).toBe(
      "",
    );
  });

  it("读取较长反馈的最后一页，并在查看时每30秒刷新", async () => {
    vi.useFakeTimers();
    api.feedback.mockResolvedValue({
      items: [{ ...thread, messageCount: 80 }],
      total: 1,
      page: 0,
      size: 20,
      totalPages: 1,
      unreadCount: 0,
    });
    await mounted();
    expect(api.feedbackDetail.mock.calls[0]![1]).toBe(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(api.feedback).toHaveBeenCalledTimes(2);
    expect(api.feedbackDetail).toHaveBeenCalledTimes(2);
  });

  it("静默刷新保留阅读历史的位置，接近底部时才跟随新消息", async () => {
    vi.useFakeTimers();
    const view = await mounted();
    const scroller = view.get(".feedback-chat-scroll").element as HTMLElement;
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 1000 },
      clientHeight: { configurable: true, value: 200 },
    });
    scroller.scrollTop = 200;
    await vi.advanceTimersByTimeAsync(30_000);
    await flushPromises();
    expect(scroller.scrollTop).toBe(200);
    scroller.scrollTop = 790;
    await vi.advanceTimersByTimeAsync(30_000);
    await flushPromises();
    expect(scroller.scrollTop).toBe(1000);
  });

  it("直达旧收件箱之外的长会话也定位最后一页，列表失败不阻挡读取", async () => {
    api.feedback.mockRejectedValue(new Error("列表暂时不可用"));
    api.feedbackDetail.mockResolvedValue({
      ...detail,
      thread: { ...thread, messageCount: 80 },
      total: 80,
      totalPages: 2,
    });
    const view = await inbox("/feedback?thread=thread-a");
    expect(api.feedbackDetail.mock.calls.map((call) => call[1])).toEqual([
      0, 1,
    ]);
    expect(view.get('[aria-label="反馈消息记录"]').text()).toContain(
      "希望增加功能",
    );
    expect(view.find('[aria-label="返回反馈收件箱"]').exists()).toBe(true);
  });
});
