import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import MomentPostCard from "../src/components/MomentPostCard.vue";
import { authState } from "../src/core/auth/session";
import type { MomentComment, MomentPost } from "../src/core/moments/types";

const api = vi.hoisted(() => ({
  commentMoment: vi.fn(),
  likeMoment: vi.fn(),
  deleteMoment: vi.fn(),
  deleteMomentComment: vi.fn(),
}));
vi.mock("../src/core/moments", () => api);
vi.mock("../src/stores/workspace", () => ({
  useWorkspaceStore: () => ({
    settings: { userName: "我", userAvatar: "我" },
  }),
}));
vi.mock("../src/core/auth/session", async () => {
  const { reactive } = await import("vue");
  return {
    authState: reactive({
      status: "authenticated",
      user: { id: "account-a" },
      accessToken: "token-a",
    }),
  };
});
vi.mock("../src/data/db", () => ({
  activeAccountId: () => "account-a",
  db: { settings: { db: {} } },
}));

const wrappers: VueWrapper[] = [];
const comments: MomentComment[] = Array.from({ length: 6 }, (_, index) => ({
  id: `comment-${index}`,
  author: index % 2 ? "ai" : "user",
  personaId: index % 2 ? "persona-a" : undefined,
  senderName: index % 2 ? "汐汐" : "我",
  content: `第 ${index + 1} 条评论`,
  createdAt: index + 1,
  ...(index === 5 ? { replyTo: "comment-0" } : {}),
}));
function post(patch: Partial<MomentPost> = {}): MomentPost {
  return {
    id: "post-a",
    personaId: "persona-a",
    senderName: "汐汐",
    avatar: "汐",
    content: "今天的陪伴",
    media: [],
    createdAt: 100,
    liked: false,
    likeCount: 0,
    comments,
    commentCount: comments.length,
    readAt: null,
    mediaStatus: "none",
    mediaError: "",
    revision: 1,
    ...patch,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { resolve, promise };
}
async function render(detail = false, preview = false) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: ["/", "/chats", "/moments/:id", "/personas/:id"].map((path) => ({
      path,
      component: { template: "<div />" },
    })),
  });
  await router.push("/");
  const view = mount(MomentPostCard, {
    props: { post: post(), detail },
    attachTo: document.body,
    global: {
      plugins: [router],
      provide: { "stellatalk:swipe-preview": preview },
    },
  });
  wrappers.push(view);
  await flushPromises();
  return view;
}
function draft(view: VueWrapper) {
  return view.get("textarea").element as HTMLTextAreaElement;
}
beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(authState, {
    status: "authenticated",
    user: { id: "account-a" },
    accessToken: "token-a",
  });
});
afterEach(() => {
  wrappers.splice(0).forEach((view) => view.unmount());
  document.body.replaceChildren();
});

describe("动态评论始终展开", () => {
  it("列表和详情默认显示所有评论与回复关系，评论按钮只聚焦输入", async () => {
    for (const detail of [false, true]) {
      const view = await render(detail);
      expect(view.findAll(".moment-comment")).toHaveLength(6);
      expect(view.find('[aria-label="展开或收起评论"]').exists()).toBe(false);
      expect(view.text()).not.toContain("查看全部");
      expect(view.get('[data-comment-id="comment-5"]').text()).toContain(
        "汐汐回复我",
      );
      await view.get('[aria-label="评论这条动态"]').trigger("click");
      expect(document.activeElement).toBe(draft(view));
      await view.get("textarea").setValue("正在写的回复");
      await view.get('[aria-label="评论这条动态"]').trigger("click");
      expect(view.findAll(".moment-comment")).toHaveLength(6);
      expect(draft(view).value).toBe("正在写的回复");
    }
  });

  it("后台收到新回复保持输入节点、焦点、草稿及已有回复对象", async () => {
    const view = await render(true);
    const input = draft(view);
    input.focus();
    await view.get("textarea").setValue("还没写完");
    input.setSelectionRange(1, 3);
    await view.setProps({
      post: post({
        revision: 2,
        comments: [
          ...comments,
          {
            id: "new",
            author: "ai",
            content: "我听着呢",
            createdAt: 8,
            replyTo: "comment-0",
          },
        ],
        commentCount: 7,
      }),
    });
    expect(draft(view)).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("还没写完");
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
    expect(view.findAll(".moment-comment")).toHaveLength(7);
    expect(view.get('[data-comment-id="comment-5"]').text()).toContain(
      "汐汐回复我",
    );
  });

  it("发送期间可继续写下一条，重复提交不会发送，返回后保留新草稿", async () => {
    const request = deferred<MomentPost>();
    api.commentMoment.mockReturnValue(request.promise);
    const view = await render(true);
    await view.get("textarea").setValue("第一条");
    await view.get("form").trigger("submit");
    expect(draft(view).disabled).toBe(false);
    await view.get("textarea").setValue("下一条还没写完");
    await view.get("form").trigger("submit");
    expect(api.commentMoment).toHaveBeenCalledTimes(1);
    request.resolve(post({ revision: 2 }));
    await flushPromises();
    expect(draft(view).value).toBe("下一条还没写完");
    expect(view.emitted("updated")).toHaveLength(1);
    expect(view.emitted("awaiting-reply")).toHaveLength(1);
    api.commentMoment.mockResolvedValue(post({ revision: 3 }));
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(api.commentMoment.mock.calls[1]?.[1]).toBe("下一条还没写完");
    expect(api.commentMoment.mock.calls[1]?.[2]).not.toBe(
      api.commentMoment.mock.calls[0]?.[2],
    );
    expect(draft(view).value).toBe("");
  });

  it("失败保留草稿，重试复用原请求标识并在成功后清空", async () => {
    api.commentMoment
      .mockRejectedValueOnce(new Error("暂时离线"))
      .mockResolvedValueOnce(post({ revision: 2 }));
    const view = await render(true);
    await view.get("textarea").setValue("  想说的话  ");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(draft(view).value).toBe("  想说的话  ");
    expect(view.get('[role="alert"]').text()).toContain("暂时离线");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(api.commentMoment.mock.calls[0]).toEqual(
      api.commentMoment.mock.calls[1],
    );
    expect(draft(view).value).toBe("");
  });

  it("发送后切换账号不会把旧响应带回当前账号", async () => {
    const request = deferred<MomentPost>();
    api.commentMoment.mockReturnValue(request.promise);
    const view = await render(true);
    await view.get("textarea").setValue("账号 A 的评论");
    await view.get("form").trigger("submit");
    Object.assign(authState, {
      user: { id: "account-b" },
      accessToken: "token-b",
    });
    await view.get("textarea").setValue("账号 B 的草稿");
    request.resolve(post({ revision: 2 }));
    await flushPromises();
    expect(draft(view).value).toBe("账号 B 的草稿");
    expect(view.emitted("updated")).toBeUndefined();
  });

  it("滑动预览保留完整评论但不打开编辑或发出请求", async () => {
    const view = await render(false, true);
    expect(view.findAll(".moment-comment")).toHaveLength(6);
    await view.get('[aria-label="评论这条动态"]').trigger("click");
    expect(view.find("textarea").exists()).toBe(false);
    expect(api.commentMoment).not.toHaveBeenCalled();
  });
});
