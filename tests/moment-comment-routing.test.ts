import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { reactive } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import MomentPostCard from "../src/components/MomentPostCard.vue";
import PersonaProfileView from "../src/views/moments/PersonaProfileView.vue";
import { authState } from "../src/core/auth/session";
import type { MomentPost } from "../src/core/moments/types";

const api = vi.hoisted(() => ({
  commentMoment: vi.fn(),
  likeMoment: vi.fn(),
  deleteMoment: vi.fn(),
  deleteMomentComment: vi.fn(),
  getMomentStats: vi.fn(),
}));
const workspace = reactive({
  settings: { userName: "我", userAvatar: "我" },
  personas: [
    { id: "persona-a", name: "汐汐", avatar: "星", createdAt: 1 },
    { id: "persona-b", name: "月月", avatar: "月", createdAt: 2 },
  ],
  connections: [],
  createChat: vi.fn(),
  notify: vi.fn(),
});
vi.mock("../src/core/moments", () => api);
vi.mock("../src/stores/workspace", () => ({
  useWorkspaceStore: () => workspace,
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
vi.mock("../src/core/account/private-vault", () => ({
  saveCloudPersonaCover: vi.fn(),
}));
vi.mock("../src/components/MomentFeed.vue", () => ({
  default: { template: "<div />" },
}));
vi.mock("../src/components/MomentSettings.vue", () => ({
  default: { template: "<div />" },
}));
vi.mock("../src/components/PersonaMediaLibrary.vue", () => ({
  default: { template: "<div />" },
}));

const wrappers: VueWrapper[] = [];
const intersections: IntersectionObserverCallback[] = [];
const idle = new Map<number, IdleRequestCallback>();
let idleId = 0;
function post(): MomentPost {
  return {
    id: "post-a",
    personaId: "persona-a",
    senderName: "汐汐",
    avatar: "星",
    content: "今天的日常",
    media: [],
    createdAt: 1,
    liked: false,
    likeCount: 0,
    commentCount: 1,
    comments: [
      {
        id: "comment-b",
        author: "ai",
        personaId: "persona-b",
        senderName: "月月",
        content: "我也看到了",
        createdAt: 2,
      },
    ],
    readAt: null,
    mediaStatus: "none",
    mediaError: "",
  };
}
async function render(profile = false, preview = false) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", component: { template: "<div />" } },
      { path: "/moments", component: { template: "<div />" } },
      { path: "/settings/personas", component: { template: "<div />" } },
      { path: "/personas/:id", component: { template: "<div />" } },
    ],
  });
  await router.push(profile ? "/personas/persona-a" : "/");
  const view = profile
    ? mount(PersonaProfileView, {
        global: {
          plugins: [router],
          provide: { "stellatalk:swipe-preview": preview },
        },
      })
    : mount(MomentPostCard, {
        props: { post: post(), detail: true },
        global: {
          plugins: [router],
          provide: { "stellatalk:swipe-preview": preview },
        },
      });
  wrappers.push(view);
  await flushPromises();
  return { view, router };
}
function visible() {
  intersections.at(-1)?.(
    [{ isIntersecting: true } as IntersectionObserverEntry],
    {} as IntersectionObserver,
  );
}
function runIdle() {
  const tasks = [...idle.values()];
  idle.clear();
  tasks.forEach((callback) =>
    callback({ didTimeout: false, timeRemaining: () => 30 }),
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(workspace.personas[0]!, { name: "汐汐", avatar: "星" });
  Object.assign(workspace.personas[1]!, { name: "月月", avatar: "月" });
  intersections.length = 0;
  idle.clear();
  idleId = 0;
  Object.assign(authState, {
    status: "authenticated",
    user: { id: "account-a" },
    accessToken: "token-a",
  });
  api.commentMoment.mockResolvedValue(post());
  api.getMomentStats.mockResolvedValue({
    postCount: 5,
    imageCount: 3,
    commentCount: 8,
  });
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        intersections.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("requestIdleCallback", (callback: IdleRequestCallback) => {
    const id = ++idleId;
    idle.set(id, callback);
    return id;
  });
  vi.stubGlobal("cancelIdleCallback", (id: number) => idle.delete(id));
});
afterEach(() => {
  wrappers.splice(0).forEach((view) => view.unmount());
  vi.unstubAllGlobals();
});

describe("动态评论指定伙伴", () => {
  it("回复其他伙伴的评论时，无@仍交给动态作者", async () => {
    const { view } = await render();
    expect(view.find("select").exists()).toBe(false);
    expect(view.find('[role="listbox"]').exists()).toBe(false);
    expect(view.text()).not.toContain("仅在你的账号内可见");
    expect(view.text()).not.toContain("由动态作者回复");
    await view.setProps({ post: { ...post(), mediaError: "unavailable" } });
    expect(view.text()).not.toContain("配图暂未生成，文字动态已保留。");
    await view.get('[aria-label="回复月月的评论"]').trigger("click");
    await view.get("textarea").setValue("我想回复这句话");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(api.commentMoment).toHaveBeenCalledWith(
      "post-a",
      "我想回复这句话",
      expect.any(String),
      { replyTo: "comment-b" },
    );
    expect(view.find(".moment-comment-target").exists()).toBe(false);
  });
  it("只有输入@才弹出伙伴候选，选择后保留target与回复位置及重试幂等", async () => {
    api.commentMoment
      .mockRejectedValueOnce(new Error("暂时离线"))
      .mockResolvedValueOnce(post());
    const { view } = await render();
    await view.get('[aria-label="回复月月的评论"]').trigger("click");
    await view.setProps({
      post: {
        ...post(),
        comments: [
          { ...post().comments[0]!, author: "user", personaId: undefined },
        ],
      },
    });
    await view.get("textarea").setValue("@");
    expect(view.findAll('[role="option"]')).toHaveLength(2);
    await view.get('[role="option"]:last-child').trigger("click");
    expect(view.find('[role="listbox"]').exists()).toBe(false);
    await view.get("textarea").setValue("@月月 你怎么看");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(api.commentMoment.mock.calls[0]?.[3]).toEqual({
      replyTo: "comment-b",
      targetPersonaId: "persona-b",
    });
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(api.commentMoment.mock.calls[0]).toEqual(
      api.commentMoment.mock.calls[1],
    );
    expect((view.get("textarea").element as HTMLTextAreaElement).value).toBe(
      "",
    );
  });
  it("输入明确@姓名也会指定伙伴，修改目标生成新幂等标识", async () => {
    api.commentMoment.mockRejectedValue(new Error("离线"));
    const { view } = await render();
    await view.get("textarea").setValue("想再问问，@月月 你也来说说");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(api.commentMoment.mock.calls[0]?.[3]).toEqual({
      targetPersonaId: "persona-b",
    });
    await view.get("textarea").setValue("@汐");
    await view.get("textarea").trigger("keydown", { key: "Enter" });
    await view.get("textarea").setValue("@汐汐 你也来说说");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(api.commentMoment.mock.calls[1]?.[2]).not.toBe(
      api.commentMoment.mock.calls[0]?.[2],
    );
    expect(api.commentMoment.mock.calls[1]?.[3]).toEqual({
      targetPersonaId: "persona-a",
    });
  });
  it("已评论的非作者不再出现在@候选，作者可继续回复", async () => {
    const { view } = await render();
    await view.get("textarea").setValue("@");
    expect(view.findAll('[role="option"]').map((item) => item.text())).toEqual([
      "@汐汐",
    ]);
    await view.setProps({
      post: {
        ...post(),
        comments: [
          ...post().comments,
          {
            id: "author-reply",
            author: "ai",
            personaId: "persona-a",
            senderName: "汐汐",
            content: "作者回复",
            createdAt: 3,
          },
        ],
      },
    });
    expect(view.findAll('[role="option"]').map((item) => item.text())).toEqual([
      "@汐汐",
    ]);
  });
  it("伙伴改名和头像更新立即反映在缓存动态及已有评论身份", async () => {
    const { view } = await render();
    Object.assign(workspace.personas[0]!, { name: "新汐汐", avatar: "新星" });
    Object.assign(workspace.personas[1]!, { name: "新月月", avatar: "新月" });
    await flushPromises();
    expect(view.get(".moment-author strong").text()).toBe("新汐汐");
    expect(view.find('[aria-label="回复新月月的评论"]').exists()).toBe(true);
    expect(view.get(".moment-author").text()).toContain("新星");
    expect(view.props()).toMatchObject({ post: { senderName: "汐汐" } });
  });
});
describe("伙伴主页统计懒加载", () => {
  it("先显示主页，占位统计可见并空闲后才请求三个计数", async () => {
    const { view } = await render(true);
    expect(api.getMomentStats).not.toHaveBeenCalled();
    expect(view.get(".moment-profile-stats").text()).toContain("—");
    visible();
    expect(api.getMomentStats).not.toHaveBeenCalled();
    runIdle();
    await flushPromises();
    expect(api.getMomentStats).toHaveBeenCalledTimes(1);
    expect(api.getMomentStats).toHaveBeenCalledWith("persona-a");
    expect(
      view.findAll(".moment-profile-stats dd").map((item) => item.text()),
    ).toEqual(["5", "3", "8"]);
  });
  it("切换伙伴取消旧统计任务，滑动预览不请求统计", async () => {
    const { view, router } = await render(true);
    visible();
    await router.push("/personas/persona-b");
    await flushPromises();
    runIdle();
    await flushPromises();
    expect(api.getMomentStats).not.toHaveBeenCalled();
    visible();
    runIdle();
    await flushPromises();
    expect(api.getMomentStats).toHaveBeenCalledWith("persona-b");
    view.unmount();
    api.getMomentStats.mockClear();
    await render(true, true);
    visible();
    runIdle();
    await flushPromises();
    expect(api.getMomentStats).not.toHaveBeenCalled();
  });
});
