import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import UserAvatar from "../src/components/UserAvatar.vue";
import MomentFeed from "../src/components/MomentFeed.vue";
import { authState } from "../src/core/auth/session";
import {
  confirmMomentRead,
  hasUnreadMoments,
  momentUnreadRevision,
  replaceMomentUnread,
  resetMomentUnread,
  unreadMomentCount,
} from "../src/core/moments/unread";
import type { MomentNotification, MomentPost } from "../src/core/moments/types";

const mocks = vi.hoisted(() => ({
  accountId: "account-a",
  getMoments: vi.fn(),
  getMoment: vi.fn(),
  getMomentSync: vi.fn(),
  markMomentRead: vi.fn(),
  save: vi.fn(),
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
  activeAccountId: () => mocks.accountId,
  db: { settings: { db: {} } },
}));
vi.mock("../src/core/network/chat", () => ({ chatRuntime: { active: {} } }));
vi.mock("../src/core/moments", () => mocks);
vi.mock("../src/core/moments/feed-cache", () => ({
  readMomentFeedCache: () => undefined,
  restoreMomentFeedCache: async () => undefined,
  saveMomentFeedCache: mocks.save,
}));
vi.mock("../src/components/MomentPostCard.vue", () => ({
  default: {
    props: ["post"],
    template: '<article :data-post-id="post.id">{{ post.content }}</article>',
  },
}));

const owner = { userId: "account-a", token: "token-a" };
const wrappers: VueWrapper[] = [];
const positions = new Map<string, number>();
function notice(postId: string, personaId = "ai-a"): MomentNotification {
  return {
    id: postId,
    postId,
    personaId,
    senderName: personaId,
    avatar: "星",
    content: "今天的动态",
    createdAt: 100,
    readAt: null,
    notificationsEnabled: true,
  };
}
function post(
  postId: string,
  personaId = "ai-a",
  author: "ai" | "user" = "ai",
): MomentPost {
  return {
    ...notice(postId, personaId),
    author,
    media: [],
    liked: false,
    likeCount: 0,
    comments: [],
    commentCount: 0,
    mediaStatus: "none",
    mediaError: "",
  };
}
function avatar(momentPersonaId?: string) {
  const wrapper = mount(UserAvatar, {
    props: { avatar: "星", name: "星星", momentPersonaId },
  });
  wrappers.push(wrapper);
  return wrapper;
}
async function feed(options = {}) {
  const wrapper = mount(MomentFeed, { attachTo: document.body, ...options });
  wrappers.push(wrapper);
  await flushPromises();
  return wrapper;
}
async function dwell(ms = 800) {
  await vi.advanceTimersByTimeAsync(ms);
  await flushPromises();
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  resetMomentUnread();
  mocks.accountId = "account-a";
  Object.assign(authState, {
    status: "authenticated",
    user: { id: "account-a" },
    accessToken: "token-a",
  });
  positions.clear();
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const top = positions.get(this.dataset.postId ?? "") ?? 0;
      return {
        x: 0,
        y: top,
        top,
        bottom: top + 200,
        left: 0,
        right: 320,
        width: 320,
        height: 200,
        toJSON() {},
      };
    },
  );
  mocks.getMoments.mockResolvedValue({
    items: [post("post-a")],
    nextCursor: null,
  });
  mocks.getMoment.mockResolvedValue(post("post-a"));
  mocks.getMomentSync.mockResolvedValue({
    items: [],
    updated: [],
    deletedIds: [],
    nextCursor: null,
  });
  mocks.markMomentRead.mockImplementation(async (postId: string) => {
    confirmMomentRead(owner, postId);
  });
});
afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
  resetMomentUnread();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("伙伴动态头像未读提示", () => {
  it("只显示在对应 AI 的头像，普通头像与其他伙伴不显示，也不发请求", () => {
    replaceMomentUnread(owner, [notice("a")]);
    expect(avatar("ai-a").find('[aria-label="有未读动态"]').exists()).toBe(
      true,
    );
    expect(avatar("ai-b").find(".avatar-moment-dot").exists()).toBe(false);
    expect(avatar().find(".avatar-moment-dot").exists()).toBe(false);
    expect(mocks.getMoments).not.toHaveBeenCalled();
    expect(mocks.markMomentRead).not.toHaveBeenCalled();
  });
  it("逐条清除，读完该伙伴的所有未读后才移除头像小点", async () => {
    replaceMomentUnread(owner, [
      notice("a1"),
      notice("a2"),
      notice("b1", "ai-b"),
    ]);
    const view = avatar("ai-a");
    confirmMomentRead(owner, "a1");
    await nextTick();
    expect(view.find(".avatar-moment-dot").exists()).toBe(true);
    confirmMomentRead(owner, "a2");
    await nextTick();
    expect(view.find(".avatar-moment-dot").exists()).toBe(false);
    expect(hasUnreadMoments("ai-b")).toBe(true);
    expect(unreadMomentCount.value).toBe(1);
  });
  it("迟到的旧轮询不能把刚读过的动态恢复为未读", () => {
    replaceMomentUnread(owner, [notice("a1"), notice("b1", "ai-b")]);
    const revision = momentUnreadRevision();
    confirmMomentRead(owner, "a1");
    replaceMomentUnread(owner, [notice("a1"), notice("b1", "ai-b")], revision);
    expect(hasUnreadMoments("ai-a")).toBe(false);
    expect(unreadMomentCount.value).toBe(1);
    replaceMomentUnread(owner, [
      { ...notice("a1"), readAt: 100 },
      notice("b1", "ai-b"),
    ]);
    expect(hasUnreadMoments("ai-a")).toBe(false);
  });
  it("退出、切账号或换 token 立即隐藏，旧请求不能污染新会话", async () => {
    replaceMomentUnread(owner, [notice("a1")]);
    const view = avatar("ai-a");
    Object.assign(authState, {
      user: { id: "account-b" },
      accessToken: "token-b",
    });
    mocks.accountId = "account-b";
    await nextTick();
    expect(view.find(".avatar-moment-dot").exists()).toBe(false);
    replaceMomentUnread(owner, [notice("a2")]);
    confirmMomentRead(owner, "a2");
    expect(unreadMomentCount.value).toBe(0);
    replaceMomentUnread({ userId: "account-b", token: "token-b" }, [
      notice("b1"),
    ]);
    expect(unreadMomentCount.value).toBe(1);
    Object.assign(authState, { accessToken: "new-token" });
    await nextTick();
    expect(view.find(".avatar-moment-dot").exists()).toBe(false);
    Object.assign(authState, {
      status: "anonymous",
      user: null,
      accessToken: null,
    });
    expect(unreadMomentCount.value).toBe(0);
  });
});

describe("看过的动态才清除提示", () => {
  it("仅标记停留在可见区域的动态，离屏和自己的动态保持原样", async () => {
    mocks.getMoments.mockResolvedValue({
      items: [post("post-a"), post("post-b", "ai-b"), post("mine", "", "user")],
      nextCursor: null,
    });
    positions.set("post-b", 2000);
    positions.set("mine", 220);
    replaceMomentUnread(owner, [notice("post-a"), notice("post-b", "ai-b")]);
    await feed();
    await dwell(500);
    expect(mocks.markMomentRead).not.toHaveBeenCalled();
    await dwell(300);
    expect(mocks.markMomentRead).toHaveBeenCalledExactlyOnceWith("post-a");
    expect(hasUnreadMoments("ai-a")).toBe(false);
    expect(hasUnreadMoments("ai-b")).toBe(true);
    positions.set("post-a", -300);
    positions.set("post-b", 20);
    window.dispatchEvent(new Event("scroll"));
    await dwell();
    expect(mocks.markMomentRead).toHaveBeenCalledWith("post-b");
    expect(unreadMomentCount.value).toBe(0);
  });
  it("快速划过、应用进后台、卸载和预览均不误标已读", async () => {
    const view = await feed();
    await dwell(200);
    positions.set("post-a", 2000);
    window.dispatchEvent(new Event("scroll"));
    await dwell();
    expect(mocks.markMomentRead).not.toHaveBeenCalled();
    positions.set("post-a", 20);
    window.dispatchEvent(new Event("scroll"));
    await dwell(200);
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await dwell();
    expect(mocks.markMomentRead).not.toHaveBeenCalled();
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await dwell(200);
    view.unmount();
    await dwell();
    expect(mocks.markMomentRead).not.toHaveBeenCalled();
    await feed({ global: { provide: { "stellatalk:swipe-preview": true } } });
    await dwell();
    expect(mocks.markMomentRead).not.toHaveBeenCalled();
  });
  it("已读请求失败保留提示，下次滚动可重试，成功后不重复请求", async () => {
    replaceMomentUnread(owner, [notice("post-a")]);
    mocks.markMomentRead.mockRejectedValueOnce(new Error("offline"));
    await feed();
    await dwell();
    expect(hasUnreadMoments("ai-a")).toBe(true);
    window.dispatchEvent(new Event("scroll"));
    await dwell();
    expect(mocks.markMomentRead).toHaveBeenCalledTimes(2);
    expect(hasUnreadMoments("ai-a")).toBe(false);
    window.dispatchEvent(new Event("scroll"));
    await dwell();
    expect(mocks.markMomentRead).toHaveBeenCalledTimes(2);
  });
  it("停留期间切换账号不会将旧动态标记到新账号", async () => {
    await feed();
    await dwell(200);
    mocks.getMoments.mockResolvedValue({ items: [], nextCursor: null });
    mocks.accountId = "account-b";
    Object.assign(authState, {
      user: { id: "account-b" },
      accessToken: "token-b",
    });
    await nextTick();
    await dwell();
    expect(mocks.markMomentRead).not.toHaveBeenCalled();
  });
});
