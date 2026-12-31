import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import OfficialFeedbackView from "../src/views/feedback/OfficialFeedbackView.vue";
import { authState } from "../src/core/auth/session";
import {
  feedbackState,
  resetFeedback,
  type FeedbackConversation,
  type FeedbackConversationMessage,
} from "../src/core/feedback";

const api = vi.hoisted(() => ({ request: vi.fn(), prepareCover: vi.fn() }));
vi.mock("../src/core/auth/session", async () => {
  const { reactive } = await import("vue");
  return {
    authState: reactive({
      status: "authenticated",
      user: { id: "account-a", displayName: "我" },
      accessToken: "token-a",
    }),
    authenticatedAccountRequest: api.request,
  };
});
vi.mock("../src/core/media/cover", () => ({ prepareCover: api.prepareCover }));

let wrapper: VueWrapper | undefined;
let messages: FeedbackConversationMessage[];
let totalPages: number;

function message(sequence: number, senderRole: "user" | "admin" = "user") {
  return {
    id: `message-${sequence}`,
    threadId: "thread-a",
    sequence,
    senderRole,
    body: `消息 ${sequence}`,
    attachments: [],
    createdAt: new Date(Date.UTC(2026, 10, 14, 10, sequence)).toISOString(),
  } satisfies FeedbackConversationMessage;
}

function conversation(page = 0): FeedbackConversation {
  return {
    items: messages,
    total: totalPages * 50,
    page,
    size: 50,
    totalPages,
    latestThreadId: messages.length ? "thread-a" : null,
    unreadCount: 0,
  };
}

function response(path: string, options: RequestInit = {}) {
  if (path.includes("/conversation?")) {
    const page = Number(
      new URL(path, "http://localhost").searchParams.get("page"),
    );
    return Promise.resolve({ data: conversation(page) });
  }
  if (path.endsWith("/read")) return Promise.resolve({ data: undefined });
  if (options.method === "POST") return Promise.resolve({ data: message(2) });
  return Promise.resolve({
    data: {
      items: [],
      total: 0,
      page: 0,
      size: 20,
      totalPages: 0,
      unreadCount: 0,
    },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function mounted() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: "/", component: { template: "<div />" } }],
  });
  await router.push("/");
  wrapper = mount(OfficialFeedbackView, {
    global: { plugins: [router], stubs: { FeedbackAttachments: true } },
  });
  await flushPromises();
  return wrapper;
}

const conversationPages = () =>
  api.request.mock.calls
    .filter(([path]) => path.includes("/conversation?"))
    .map(([path]) =>
      Number(new URL(path, "http://localhost").searchParams.get("page")),
    );

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  Object.assign(authState, {
    status: "authenticated",
    user: { id: "account-a", displayName: "我" },
    accessToken: "token-a",
  });
  resetFeedback();
  messages = [message(1)];
  totalPages = 1;
  api.request.mockImplementation(response);
  api.prepareCover.mockResolvedValue("data:image/png;base64,aGVsbG8=");
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  resetFeedback();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("独立官方反馈会话", () => {
  it("发送失败保留草稿，重试复用请求ID并把回复作为纯文本显示", async () => {
    messages = [
      { ...message(1, "admin"), body: "<img src=x onerror=alert(1)> 官方回复" },
    ];
    const view = await mounted();
    expect(view.get(".feedback-body").text()).toContain("<img src=x");
    expect(view.find(".feedback-body img").exists()).toBe(false);
    await view.get("textarea").setValue("新的建议");
    api.request.mockImplementation((path, options) =>
      options?.method === "POST" && !path.endsWith("/read")
        ? Promise.reject(new Error("暂时断网"))
        : response(path, options),
    );
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(view.get("textarea").element.value).toBe("新的建议");
    expect(view.get('[role="alert"]').text()).toContain("暂时断网");
    api.request.mockImplementation(response);
    await view.get("form").trigger("submit");
    await flushPromises();
    const sends = api.request.mock.calls.filter(
      ([path, options]) =>
        options?.method === "POST" && !path.endsWith("/read"),
    );
    expect(JSON.parse(sends[0]![1].body)).toEqual(
      JSON.parse(sends[1]![1].body),
    );
    expect(view.get("textarea").element.value).toBe("");
  });

  it("发送中切换账号后丢弃旧失败与草稿，并立即读取当前账号会话", async () => {
    const view = await mounted();
    const old = deferred<unknown>();
    api.request.mockImplementation((path, options) =>
      options?.method === "POST" && !path.endsWith("/read")
        ? old.promise
        : response(path, options),
    );
    await view.get("textarea").setValue("账号 A 的私密内容");
    await view.get("form").trigger("submit");
    messages = [{ ...message(2), body: "账号 B 的历史" }];
    Object.assign(authState, {
      user: { id: "account-b" },
      accessToken: "token-b",
    });
    await flushPromises();
    expect(view.text()).toContain("账号 B 的历史");
    old.reject(new Error("账号 A 发送失败"));
    await flushPromises();
    expect(view.get("textarea").element.value).toBe("");
    expect(view.text()).not.toContain("账号 A");
    expect(view.get("textarea").attributes("disabled")).toBeUndefined();
  });

  it("创建结果丢失后即使轮询发现新线程，重试仍沿用原端点和请求ID", async () => {
    messages = [];
    totalPages = 0;
    const view = await mounted();
    await view.get("textarea").setValue("可能已经送达的反馈");
    api.request.mockImplementation((path, options) =>
      options?.method === "POST" && !path.endsWith("/read")
        ? Promise.reject(new Error("响应丢失"))
        : response(path, options),
    );
    await view.get("form").trigger("submit");
    await flushPromises();
    messages = [message(1)];
    totalPages = 1;
    api.request.mockImplementation((path, options) =>
      path === "/me/feedback" && options?.method === "POST"
        ? Promise.resolve({ data: { thread: { id: "thread-a" }, messages } })
        : response(path, options),
    );
    await view.get('[aria-label="刷新反馈"]').trigger("click");
    await flushPromises();
    await view.get("form").trigger("submit");
    await flushPromises();
    const sends = api.request.mock.calls.filter(
      ([path, options]) =>
        options?.method === "POST" && !path.endsWith("/read"),
    );
    expect(sends.map(([path]) => path)).toEqual([
      "/me/feedback",
      "/me/feedback",
    ]);
    expect(JSON.parse(sends[1]![1].body)).toEqual(
      JSON.parse(sends[0]![1].body),
    );
    expect(view.get("textarea").element.value).toBe("");
  });

  it("线程已满明确拒绝后允许刷新切换发送目标", async () => {
    const view = await mounted();
    await view.get("textarea").setValue("继续反馈");
    api.request.mockImplementation((path, options) =>
      options?.method === "POST" && !path.endsWith("/read")
        ? Promise.reject(
            Object.assign(new Error("线程已满"), { code: "FEEDBACK_LIMIT" }),
          )
        : response(path, options),
    );
    await view.get("form").trigger("submit");
    await flushPromises();
    api.request.mockImplementation((path, options) =>
      path.includes("/conversation?")
        ? Promise.resolve({
            data: { ...conversation(), latestThreadId: "thread-b" },
          })
        : response(path, options),
    );
    await view.get('[aria-label="刷新反馈"]').trigger("click");
    await flushPromises();
    await view.get("form").trigger("submit");
    await flushPromises();
    const sends = api.request.mock.calls.filter(
      ([path, options]) =>
        options?.method === "POST" && !path.endsWith("/read"),
    );
    expect(sends.map(([path]) => path)).toEqual([
      "/me/feedback/thread-a/messages",
      "/me/feedback/thread-b/messages",
    ]);
    expect(JSON.parse(sends[1]![1].body).clientRequestId).not.toBe(
      JSON.parse(sends[0]![1].body).clientRequestId,
    );
  });

  it("图片处理中切换账号不会把旧账号图片写入新草稿", async () => {
    const view = await mounted();
    const old = deferred<string>();
    api.prepareCover.mockReturnValueOnce(old.promise);
    const input = view.get('input[aria-label="选择反馈图片"]');
    Object.defineProperty(input.element, "files", {
      value: [new File(["image"], "secret.png", { type: "image/png" })],
    });
    await input.trigger("change");
    Object.assign(authState, {
      user: { id: "account-b" },
      accessToken: "token-b",
    });
    old.resolve("data:image/png;base64,cHJpdmF0ZQ==");
    await flushPromises();
    expect(view.find(".feedback-draft").exists()).toBe(false);
  });

  it("仅图片也可发送，失败后保留附件并复用同一请求重试", async () => {
    const view = await mounted();
    const input = view.get('input[aria-label="选择反馈图片"]');
    Object.defineProperty(input.element, "files", {
      value: [new File(["image"], "image.png", { type: "image/png" })],
    });
    await input.trigger("change");
    await flushPromises();
    expect(view.find(".feedback-draft img").exists()).toBe(true);
    expect(
      view.get('[aria-label="发送反馈"]').attributes("disabled"),
    ).toBeUndefined();
    api.request.mockImplementation((path, options) =>
      options?.method === "POST" && !path.endsWith("/read")
        ? Promise.reject(new Error("图片发送失败"))
        : response(path, options),
    );
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(view.find(".feedback-draft img").exists()).toBe(true);
    api.request.mockImplementation(response);
    await view.get("form").trigger("submit");
    await flushPromises();
    const sends = api.request.mock.calls.filter(
      ([path, options]) =>
        options?.method === "POST" && !path.endsWith("/read"),
    );
    const first = JSON.parse(sends[0]![1].body);
    expect(first.body).toBe("");
    expect(first.attachments).toEqual([
      { dataUrl: "data:image/png;base64,aGVsbG8=" },
    ]);
    expect(JSON.parse(sends[1]![1].body)).toEqual(first);
    expect(view.find(".feedback-draft").exists()).toBe(false);
  });

  it("已读同步失败后刷新会话会重试，成功后不再重复提交", async () => {
    messages = [message(1, "admin")];
    let attempts = 0;
    api.request.mockImplementation((path, options) => {
      if (path.endsWith("/read") && ++attempts === 1)
        return Promise.reject(new Error("已读同步失败"));
      return response(path, options);
    });
    const view = await mounted();
    expect(feedbackState.readError).toBe("已读同步失败");
    await view.get('[aria-label="刷新反馈"]').trigger("click");
    await flushPromises();
    expect(attempts).toBe(2);
    expect(feedbackState.readError).toBe("");
    await view.get('[aria-label="刷新反馈"]').trigger("click");
    await flushPromises();
    expect(attempts).toBe(2);
  });

  it("轮询最新消息后继续加载下一页历史，保留已经加载的消息", async () => {
    vi.useFakeTimers();
    totalPages = 3;
    api.request.mockImplementation((path, options) => {
      if (path.includes("/conversation?")) {
        const page = Number(
          new URL(path, "http://localhost").searchParams.get("page"),
        );
        return Promise.resolve({
          data: { ...conversation(page), items: [message(3 - page)] },
        });
      }
      return response(path, options);
    });
    const view = await mounted();
    await view.get(".feedback-earlier button").trigger("click");
    await flushPromises();
    await vi.advanceTimersByTimeAsync(30_000);
    await view.get(".feedback-earlier button").trigger("click");
    await flushPromises();
    expect(conversationPages()).toEqual([0, 1, 0, 2]);
    expect(view.findAll(".feedback-body").map((item) => item.text())).toEqual([
      "消息 1",
      "消息 2",
      "消息 3",
    ]);
    expect(view.find(".feedback-earlier").exists()).toBe(false);
  });

  it.each([
    {
      failure: new Error("会话加载失败"),
      expected: "会话加载失败",
    },
    {
      failure: Object.assign(
        new Error("无法连接账号服务，请检查服务是否已启动。"),
        {
          code: "SERVICE_UNAVAILABLE",
        },
      ),
      expected: "暂时无法连接官方服务，请检查网络后重试。",
    },
  ])(
    "首次加载失败时明确提示 $expected 并保留登录状态和重试入口",
    async ({ failure, expected }) => {
      api.request.mockImplementation((path, options) =>
        path.includes("/conversation?")
          ? Promise.reject(failure)
          : response(path, options),
      );
      const view = await mounted();
      expect(view.get(".feedback-heading strong").text()).toBe("联系官方");
      expect(view.get(".feedback-retry").text()).toContain(expected);
      expect(view.find(".feedback-empty").exists()).toBe(false);
      expect(authState.status).toBe("authenticated");
      api.request.mockImplementation(response);
      await view.get(".feedback-retry button").trigger("click");
      await flushPromises();
      expect(view.find(".feedback-retry").exists()).toBe(false);
      expect(view.get(".feedback-body").text()).toBe("消息 1");
    },
  );
});
