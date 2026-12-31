import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DOMWrapper,
  flushPromises,
  mount,
  type VueWrapper,
} from "@vue/test-utils";
import { reactive } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import MomentComposer from "../src/components/MomentComposer.vue";
import MomentFeed from "../src/components/MomentFeed.vue";
import { clearMomentFeedCache, readMomentFeedCache } from "../src/core/moments/feed-cache";
import MomentPostCard from "../src/components/MomentPostCard.vue";
import { authState } from "../src/core/auth/session";
import { chatRuntime } from "../src/core/network/chat";
import {
  prepareMomentImages,
  MAX_MOMENT_IMAGE_LENGTH,
} from "../src/core/moments/media";
import type { MomentPost } from "../src/core/moments/types";

const api = vi.hoisted(() => ({
  publishUserMoment: vi.fn(),
  getMoments: vi.fn(),
  getMoment: vi.fn(),
  getMomentSync: vi.fn(),
  markMomentRead: vi.fn(),
  likeMoment: vi.fn(),
  commentMoment: vi.fn(),
  deleteMoment: vi.fn(),
  deleteMomentComment: vi.fn(),
  prepareCover: vi.fn(),
  scope: { accountId: "account-a", database: {} },
}));
const workspace = reactive({
  settings: { userName: "我的昵称", userAvatar: "我" },
  personas: [],
});
vi.mock("../src/core/moments", () => api);
vi.mock("../src/stores/workspace", () => ({
  useWorkspaceStore: () => workspace,
}));
vi.mock("../src/core/media/cover", () => ({ prepareCover: api.prepareCover }));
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
vi.mock("../src/core/network/chat", async () => {
  const { reactive } = await import("vue");
  return { chatRuntime: reactive({ active: {} }) };
});
vi.mock("../src/data/db", () => ({
  activeAccountId: () => api.scope.accountId,
  db: {
    settings: {
      get db() {
        return api.scope.database;
      },
    },
  },
}));
const auth = authState as {
  status: string;
  user: { id: string } | null;
  accessToken: string | null;
};
const picture =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const wrappers: VueWrapper[] = [];
const clipboardDescriptor = Object.getOwnPropertyDescriptor(
  navigator,
  "clipboard",
);
const writeClipboard = vi.fn();
function post(patch: Partial<MomentPost> = {}): MomentPost {
  return {
    id: "post-a",
    personaId: "persona-a",
    senderName: "汐汐",
    avatar: "汐",
    content: "今天也想和你说说话",
    media: [],
    createdAt: 100,
    liked: false,
    likeCount: 0,
    comments: [],
    commentCount: 0,
    readAt: null,
    mediaStatus: "none",
    mediaError: "",
    version: 1,
    author: "ai",
    ...patch,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}
function syncResult(patch: Partial<{ items: MomentPost[]; nextCursor: string | null; updated: MomentPost[]; deletedIds: string[] }> = {}) {
  return { items: [] as MomentPost[], nextCursor: null as string | null, updated: [] as MomentPost[], deletedIds: [] as string[], ...patch };
}
function position(value: MomentPost) {
  return btoa(`${value.createdAt}:${value.id}`).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
beforeEach(() => {
  clearMomentFeedCache();
  vi.resetAllMocks();
  writeClipboard.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: writeClipboard },
  });
  Object.keys(chatRuntime.active).forEach(
    (id) => delete chatRuntime.active[id],
  );
  Object.assign(auth, {
    status: "authenticated",
    user: { id: "account-a" },
    accessToken: "token-a",
  });
  Object.assign(api.scope, { accountId: "account-a", database: {} });
  api.getMoments.mockResolvedValue({ items: [], nextCursor: null });
  api.getMomentSync.mockResolvedValue(syncResult());
  api.markMomentRead.mockResolvedValue(undefined);
  api.prepareCover.mockResolvedValue(picture);
  api.publishUserMoment.mockResolvedValue(
    post({ author: "user", personaId: "", senderName: "我的昵称" }),
  );
});
afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (clipboardDescriptor)
    Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
  else Reflect.deleteProperty(navigator, "clipboard");
});
async function render<
  T extends typeof MomentComposer | typeof MomentFeed | typeof MomentPostCard,
>(component: T, props = {}, preview = false) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: ["/", "/chats", "/moments/:id", "/personas/:id"].map((path) => ({
      path,
      component: { template: "<div />" },
    })),
  });
  await router.push("/");
  const view = mount(component as typeof MomentComposer, {
    props,
    attachTo: document.body,
    global: {
      plugins: [router],
      provide: { "stellatalk:swipe-preview": preview },
    },
  });
  wrappers.push(view);
  await flushPromises();
  return view as unknown as VueWrapper<InstanceType<T>>;
}
function selectFiles(count = 1) {
  const input = document.querySelector<HTMLInputElement>(
    '[aria-label="动态图片文件"]',
  )!;
  Object.defineProperty(input, "files", {
    configurable: true,
    value: Array.from(
      { length: count },
      (_, i) => new File(["image"], `image${i}.png`, { type: "image/png" }),
    ),
  });
  input.dispatchEvent(new Event("change"));
}
function submit() {
  document
    .querySelector(".moment-composer")!
    .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}
function commentPost() {
  return post({
    comments: [
      { id: "mine", author: "user", content: "今天的云很好看", createdAt: 1 },
      {
        id: "theirs",
        author: "ai",
        personaId: "persona-a",
        senderName: "汐汐",
        content: "想和你一起看",
        createdAt: 2,
      },
    ],
    commentCount: 2,
  });
}
function commentTouch(element: Element, type: string, x = 30, y = 40) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: x,
    clientY: y,
  });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    pointerType: { value: "touch" },
    isPrimary: { value: true },
  });
  element.dispatchEvent(event);
  return event;
}
const recallMenu = () =>
  document.querySelector<HTMLElement>(".moment-comment-menu");
function commentMenuItem(label: string) {
  return [
    ...recallMenu()!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  ].find((button) => button.textContent?.trim() === label)!;
}
async function clickCommentAction(label: string) {
  await new DOMWrapper(commentMenuItem(label)).trigger("click");
  await flushPromises();
}
async function clickRecall(confirm = true) {
  await clickCommentAction("撤回");
  if (confirm) {
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(1);
    document
      .querySelector<HTMLButtonElement>(
        '[data-action="confirm-comment-recall"]',
      )
      ?.click();
    await flushPromises();
  }
}

describe("用户动态发布", () => {
  it("失败保留文字图片，重试复用幂等键，成功后发出新帖", async () => {
    api.publishUserMoment.mockRejectedValueOnce(new Error("网络暂不可用"));
    const view = await render(MomentComposer);
    const textarea = document.querySelector<HTMLTextAreaElement>(
      '[aria-label="动态内容"]',
    )!;
    textarea.value = "  想分享的日常  ";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    selectFiles();
    await flushPromises();
    submit();
    await flushPromises();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "网络暂不可用",
    );
    expect(textarea.value).toBe("  想分享的日常  ");
    expect(document.querySelectorAll(".composer-image")).toHaveLength(1);
    submit();
    await flushPromises();
    expect(api.publishUserMoment.mock.calls[0]?.[0]).toEqual(
      api.publishUserMoment.mock.calls[1]?.[0],
    );
    expect(api.publishUserMoment.mock.calls[1]?.[0].content).toBe(
      "想分享的日常",
    );
    expect(view.emitted("published")).toHaveLength(1);
    expect(view.emitted("close")).toHaveLength(1);
  });
  it("允许纯图片，超量图片整批拒绝，已选图片可移除", async () => {
    await render(MomentComposer);
    selectFiles(4);
    await flushPromises();
    expect(api.prepareCover).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "最多添加 3",
    );
    selectFiles(2);
    await flushPromises();
    document
      .querySelector<HTMLButtonElement>('[aria-label="移除图片 1"]')!
      .click();
    await flushPromises();
    submit();
    await flushPromises();
    expect(api.publishUserMoment.mock.calls[0]?.[0]).toMatchObject({
      content: "",
      media: [{ type: "image", url: picture }],
    });
  });
  it("内容改变后的重试使用新的幂等键", async () => {
    api.publishUserMoment.mockRejectedValue(new Error("offline"));
    await render(MomentComposer);
    const textarea = document.querySelector<HTMLTextAreaElement>("textarea")!;
    textarea.value = "第一版";
    textarea.dispatchEvent(new Event("input"));
    submit();
    await flushPromises();
    textarea.value = "第二版";
    textarea.dispatchEvent(new Event("input"));
    submit();
    await flushPromises();
    expect(api.publishUserMoment.mock.calls[0]?.[0].clientRequestId).not.toBe(
      api.publishUserMoment.mock.calls[1]?.[0].clientRequestId,
    );
  });
  it("图片处理时取消丢弃在途结果", async () => {
    const pending = deferred<string>();
    api.prepareCover.mockReturnValueOnce(pending.promise);
    const view = await render(MomentComposer);
    selectFiles();
    await flushPromises();
    document
      .querySelector<HTMLElement>(".dialog")!
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    pending.resolve(picture);
    await flushPromises();
    expect(view.emitted("close")).toHaveLength(1);
    expect(document.querySelectorAll(".composer-image")).toHaveLength(0);
    expect(api.publishUserMoment).not.toHaveBeenCalled();
  });
  it("发布中切换会话取消请求并忽略旧返回", async () => {
    const pending = deferred<MomentPost>();
    api.publishUserMoment.mockReturnValueOnce(pending.promise);
    const view = await render(MomentComposer);
    const textarea = document.querySelector<HTMLTextAreaElement>("textarea")!;
    textarea.value = "旧账号内容";
    textarea.dispatchEvent(new Event("input"));
    submit();
    await flushPromises();
    auth.accessToken = "new-token";
    await flushPromises();
    expect(api.publishUserMoment.mock.calls[0]?.[1].aborted).toBe(true);
    pending.resolve(post());
    await flushPromises();
    expect(view.emitted("published")).toBeUndefined();
    expect(view.emitted("close")).toHaveLength(1);
  });
});

describe("用户与伙伴互动展示", () => {
  it("内联显示已有回复的双方姓名，输入条使用本人头像并可直接聚焦", async () => {
    const view = await render(MomentPostCard, {
      post: post({
        comments: [
          { id: "c1", author: "user", content: "今天的云很好看", createdAt: 1 },
          {
            id: "c2",
            author: "ai",
            personaId: "persona-a",
            senderName: "汐汐",
            replyTo: "c1",
            content: "想和你一起看",
            createdAt: 2,
          },
        ],
        commentCount: 2,
      }),
    });
    const reply = view.findAll(".moment-comment")[1]!;
    expect(reply.text()).toContain("汐汐回复我的昵称：想和你一起看");
    expect(
      reply.findAll(".moment-comment-author").map((name) => name.text()),
    ).toEqual(["汐汐", "我的昵称"]);
    expect(view.get(".moment-comment-prompt .user-avatar").text()).toBe("我");
    await view.get(".moment-comment-prompt").trigger("click");
    expect(document.activeElement).toBe(view.get("textarea").element);
    expect(view.find('[aria-label="删除这条评论"]').exists()).toBe(false);
    expect(api.commentMoment).not.toHaveBeenCalled();
  });

  it("用户头像打开统一抽屉，点赞和评论显示各自名字与主页，隐藏回复失败占位", async () => {
    const view = await render(MomentPostCard, {
      detail: true,
      post: post({
        author: "user",
        personaId: "",
        senderName: "我的昵称",
        replyError: "offline",
        likes: [
          {
            author: "ai",
            personaId: "persona-b",
            senderName: "小星",
            avatar: "星",
          },
        ],
        comments: [
          {
            id: "c1",
            author: "ai",
            personaId: "persona-b",
            senderName: "小星",
            avatar: "星",
            content: "好喜欢这张照片",
            createdAt: 2,
          },
        ],
      }),
    });
    expect(view.get(".moment-author").attributes("href")).toBe(
      "/chats?profile=1",
    );
    expect(view.get(".moment-likes a").text()).toBe("小星");
    expect(view.get(".moment-comment-author").text()).toBe("小星");
    expect(view.get(".moment-comment-author").attributes("href")).toBe(
      "/personas/persona-b",
    );
    expect(view.text()).not.toContain("暂未回复");
  });
});

describe("评论长按操作菜单", () => {
  it("用户和AI评论均可复制全文，不触发回复或删除", async () => {
    const view = await render(MomentPostCard, { post: commentPost() });
    for (const [id, content] of [
      ["mine", "今天的云很好看"],
      ["theirs", "想和你一起看"],
    ]) {
      await view.get(`[data-comment-id="${id}"]`).trigger("contextmenu");
      expect(
        [...recallMenu()!.querySelectorAll("button")].map((button) =>
          button.textContent?.trim(),
        ),
      ).toEqual(["复制", "撤回"]);
      await clickCommentAction("复制");
      expect(writeClipboard).toHaveBeenLastCalledWith(content);
      expect(recallMenu()).toBeNull();
    }
    expect(api.deleteMomentComment).not.toHaveBeenCalled();
    expect(api.commentMoment).not.toHaveBeenCalled();
    expect(view.find("textarea").exists()).toBe(false);
  });

  it("独立回复按钮仍可回复AI评论，发送时保留准确的回复目标", async () => {
    api.commentMoment.mockResolvedValueOnce(post());
    const view = await render(MomentPostCard, { post: commentPost() });
    await view
      .get('[data-comment-id="theirs"] .moment-comment-reply-button')
      .trigger("click");
    expect(recallMenu()).toBeNull();
    expect(view.get(".moment-comment-target").text()).toContain("回复 汐汐");
    const input = view.get("textarea");
    expect(document.activeElement).toBe(input.element);
    await input.setValue("下次一起看");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(api.commentMoment).toHaveBeenCalledExactlyOnceWith(
      "post-a",
      "下次一起看",
      expect.any(String),
      { replyTo: "theirs" },
    );
    expect(api.deleteMomentComment).not.toHaveBeenCalled();
  });

  it("复制失败可重试，数据库变化后旧复制和撤回入口失效", async () => {
    writeClipboard.mockRejectedValueOnce(new Error("permission denied"));
    const view = await render(MomentPostCard, { post: commentPost() });
    const mine = view.get('[data-comment-id="mine"]');
    await mine.trigger("contextmenu");
    await clickCommentAction("复制");
    expect(view.get('[role="alert"]').text()).toBe("复制失败，请重试。");
    expect(recallMenu()).not.toBeNull();
    await clickCommentAction("复制");
    expect(recallMenu()).toBeNull();
    await mine.trigger("contextmenu");
    api.scope.database = {};
    await clickCommentAction("复制");
    expect(writeClipboard).toHaveBeenCalledTimes(2);
    expect(recallMenu()).toBeNull();
    await mine.trigger("contextmenu");
    api.scope.database = {};
    await clickCommentAction("撤回");
    expect(view.find("textarea").exists()).toBe(false);
    expect(recallMenu()).toBeNull();
    expect(
      document.querySelector('[data-action="confirm-comment-recall"]'),
    ).toBeNull();
    expect(api.deleteMomentComment).not.toHaveBeenCalled();
  });

  it("评论和菜单阻止原生选字，评论输入框仍可选择编辑", async () => {
    const view = await render(MomentPostCard, {
      post: commentPost(),
      detail: true,
    });
    const select = (target: Element) => {
      const event = new Event("selectstart", {
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    for (const comment of view.findAll(".moment-comment"))
      expect(select(comment.get("p").element)).toBe(true);
    await view.get('[data-comment-id="theirs"]').trigger("contextmenu");
    expect(select(commentMenuItem("复制"))).toBe(true);
    expect(select(document.querySelector(".moment-comment-backdrop")!)).toBe(
      true,
    );
    const nativeMenu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    document
      .querySelector(".moment-comment-backdrop")!
      .dispatchEvent(nativeMenu);
    expect(nativeMenu.defaultPrevented).toBe(true);
    expect(recallMenu()).not.toBeNull();
    await new DOMWrapper(recallMenu()!).trigger("keydown", { key: "Escape" });
    const input = view.get<HTMLTextAreaElement>("textarea");
    expect(select(input.element)).toBe(false);
    await input.setValue("编辑评论");
    input.element.setSelectionRange(0, 2);
    expect(input.element.selectionStart).toBe(0);
    expect(input.element.selectionEnd).toBe(2);
  });

  it("旧复制请求完成不会关闭后来打开的其他评论菜单", async () => {
    const pending = deferred<void>();
    writeClipboard.mockReturnValueOnce(pending.promise);
    const view = await render(MomentPostCard, { post: commentPost() });
    await view.get('[data-comment-id="mine"]').trigger("contextmenu");
    await clickCommentAction("复制");
    await new DOMWrapper(
      document.querySelector(".moment-comment-backdrop")!,
    ).trigger("pointerdown");
    await view.get('[data-comment-id="theirs"]').trigger("contextmenu");
    pending.resolve();
    await flushPromises();
    expect(recallMenu()).not.toBeNull();
    expect(
      view.get('[data-comment-id="theirs"]').attributes("aria-expanded"),
    ).toBe("true");
    expect(commentMenuItem("引用")).toBeUndefined();
    expect(commentMenuItem("撤回")).toBeDefined();
  });

  it("选择撤回先确认，取消不删除，账号和数据库变化使待确认失效", async () => {
    const view = await render(MomentPostCard, { post: commentPost() });
    const mine = view.get('[data-comment-id="mine"]');
    await mine.trigger("contextmenu");
    await clickRecall(false);
    const confirmation = () =>
      document.querySelector<HTMLButtonElement>(
        '[data-action="confirm-comment-recall"]',
      );
    expect(confirmation()).not.toBeNull();
    expect(api.deleteMomentComment).not.toHaveBeenCalled();
    document
      .querySelector<HTMLElement>('[role="dialog"]')!
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    await flushPromises();
    expect(confirmation()).toBeNull();
    expect(api.deleteMomentComment).not.toHaveBeenCalled();
    await mine.trigger("contextmenu");
    await clickRecall(false);
    api.scope.database = {};
    confirmation()!.click();
    await flushPromises();
    expect(confirmation()).toBeNull();
    expect(api.deleteMomentComment).not.toHaveBeenCalled();
    await mine.trigger("contextmenu");
    await clickRecall(false);
    auth.accessToken = "new-token";
    await flushPromises();
    expect(confirmation()).toBeNull();
    expect(api.deleteMomentComment).not.toHaveBeenCalled();
  });
  it("右键和键盘可操作用户与AI评论，均只有复制撤回且取消恢复焦点", async () => {
    // 固定时间覆盖菜单挂载与点击发生在同毫秒的情况。
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const view = await render(MomentPostCard, {
      post: commentPost(),
      detail: true,
    });
    const mine = view.get('[data-comment-id="mine"]'),
      theirs = view.get('[data-comment-id="theirs"]');
    expect(mine.attributes("tabindex")).toBe("0");
    expect(theirs.attributes("tabindex")).toBe("0");
    await theirs.trigger("contextmenu");
    await theirs.trigger("keydown", { key: "F10", shiftKey: true });
    expect(
      [...recallMenu()!.querySelectorAll("button")].map((button) =>
        button.textContent?.trim(),
      ),
    ).toEqual(["复制", "撤回"]);
    expect(commentMenuItem("引用")).toBeUndefined();
    await new DOMWrapper(recallMenu()!).trigger("keydown", { key: "Escape" });
    await mine.trigger("contextmenu", { clientX: 10, clientY: 20 });
    expect(
      [...recallMenu()!.querySelectorAll("button")].map((button) =>
        button.textContent?.trim(),
      ),
    ).toEqual(["复制", "撤回"]);
    expect(document.activeElement).toBe(recallMenu()?.querySelector("button"));
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await flushPromises();
    expect(recallMenu()).toBeNull();
    expect(document.activeElement).toBe(mine.element);
    await mine.trigger("keydown", { key: "F10", shiftKey: true });
    expect(recallMenu()).not.toBeNull();
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
    );
    await flushPromises();
    expect(recallMenu()).toBeNull();
    await mine.trigger("keydown", { key: "ContextMenu" });
    // trigger 会处理 Vue 的事件时间戳保护，避免原生 click 被误判为开菜单的旧事件。
    await new DOMWrapper(
      document.querySelector<HTMLElement>(".moment-comment-backdrop")!,
    ).trigger("click");
    expect(recallMenu()).toBeNull();
    expect(document.activeElement).toBe(mine.element);
    expect(api.deleteMomentComment).not.toHaveBeenCalled();
  });

  it.each(["contextmenu", "keydown"])(
    "%s打开菜单后，外部指针按下关闭菜单并恢复评论焦点",
    async (event) => {
      vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
      const view = await render(MomentPostCard, { post: commentPost() });
      const mine = view.get('[data-comment-id="mine"]');
      await mine.trigger(event, { key: "ContextMenu" });
      expect(recallMenu()).not.toBeNull();
      await new DOMWrapper(
        document.querySelector<HTMLElement>(".moment-comment-backdrop")!,
      ).trigger("pointerdown");
      expect(recallMenu()).toBeNull();
      expect(document.activeElement).toBe(mine.element);
      expect(api.deleteMomentComment).not.toHaveBeenCalled();
    },
  );

  it("撤回沿用删除API，失败保留评论和错误，重新打开后可重试", async () => {
    const updated = post({
      comments: [commentPost().comments[1]!],
      commentCount: 1,
    });
    api.deleteMomentComment
      .mockRejectedValueOnce(new Error("撤回暂未成功"))
      .mockResolvedValueOnce(updated);
    const view = await render(MomentPostCard, { post: commentPost() });
    const mine = view.get('[data-comment-id="mine"]');
    await mine.trigger("contextmenu");
    await clickRecall();
    expect(recallMenu()).toBeNull();
    expect(api.deleteMomentComment).toHaveBeenCalledExactlyOnceWith(
      "post-a",
      "mine",
    );
    expect(view.get('[role="alert"]').text()).toBe("撤回暂未成功");
    expect(view.find('[data-comment-id="mine"]').exists()).toBe(true);
    expect(view.emitted("updated")).toBeUndefined();
    await mine.trigger("keydown", { key: "Enter" });
    await clickRecall();
    expect(api.deleteMomentComment).toHaveBeenCalledTimes(2);
    expect(view.emitted("updated")?.[0]).toEqual([updated]);
  });

  it("AI评论也可确认撤回，成功后使用API返回的动态更新页面", async () => {
    const updated = post({
      comments: [commentPost().comments[0]!],
      commentCount: 1,
    });
    api.deleteMomentComment.mockResolvedValueOnce(updated);
    const view = await render(MomentPostCard, { post: commentPost() });
    await view.get('[data-comment-id="theirs"]').trigger("contextmenu");
    await clickRecall(false);
    expect(api.deleteMomentComment).not.toHaveBeenCalled();
    expect(recallMenu()).toBeNull();
    document
      .querySelector<HTMLButtonElement>(
        '[data-action="confirm-comment-recall"]',
      )!
      .click();
    await flushPromises();
    expect(api.deleteMomentComment).toHaveBeenCalledExactlyOnceWith(
      "post-a",
      "theirs",
    );
    expect(view.emitted("updated")?.[0]).toEqual([updated]);
    expect(api.commentMoment).not.toHaveBeenCalled();
  });

  it("长按450ms才弹菜单，抬手兼容点击不会打开昵称资料", async () => {
    vi.useFakeTimers();
    const view = await render(MomentPostCard, { post: commentPost() });
    const mine = view.get('[data-comment-id="mine"]'),
      name = mine.get("a");
    commentTouch(name.element, "pointerdown");
    await vi.advanceTimersByTimeAsync(449);
    expect(recallMenu()).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(recallMenu()).not.toBeNull();
    commentTouch(name.element, "pointerup");
    const click = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      detail: 1,
    });
    name.element.dispatchEvent(click);
    await flushPromises();
    expect(click.defaultPrevented).toBe(true);
    expect(view.vm.$router.currentRoute.value.path).toBe("/");
    expect(api.deleteMomentComment).not.toHaveBeenCalled();
  });

  it("长按抬手补发到遮罩的点击保留菜单，后续真实点击仍可撤回", async () => {
    vi.useFakeTimers();
    api.deleteMomentComment.mockResolvedValueOnce(post());
    const view = await render(MomentPostCard, { post: commentPost() });
    const mine = view.get('[data-comment-id="mine"]');
    commentTouch(mine.element, "pointerdown");
    await vi.advanceTimersByTimeAsync(450);
    commentTouch(mine.element, "pointerup");
    const compatibilityClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      detail: 1,
    });
    document
      .querySelector(".moment-comment-backdrop")!
      .dispatchEvent(compatibilityClick);
    await flushPromises();
    expect(compatibilityClick.defaultPrevented).toBe(true);
    expect(recallMenu()).not.toBeNull();
    expect(api.deleteMomentComment).not.toHaveBeenCalled();
    const button = commentMenuItem("撤回");
    await vi.advanceTimersByTimeAsync(1);
    commentTouch(button, "pointerdown");
    await flushPromises();
    expect(recallMenu()).not.toBeNull();
    await clickRecall();
    expect(api.deleteMomentComment).toHaveBeenCalledWith("post-a", "mine");
  });

  it("少量抖动与原有选区不阻挡长按，操作由自定义菜单承接", async () => {
    vi.useFakeTimers();
    const view = await render(MomentPostCard, { post: commentPost() });
    const mine = view.get('[data-comment-id="mine"]');
    const elsewhere = document.createElement("p");
    elsewhere.textContent = "此前选中的其他文字";
    document.body.append(elsewhere);
    const selection = window.getSelection()!;
    selection.selectAllChildren(elsewhere);
    commentTouch(mine.element, "pointerdown");
    commentTouch(mine.element, "pointermove", 38, 43);
    await vi.advanceTimersByTimeAsync(450);
    expect(recallMenu()).not.toBeNull();
    document.dispatchEvent(new Event("scroll"));
    await flushPromises();
    selection.selectAllChildren(mine.get("p").element);
    commentTouch(mine.element, "pointerdown");
    await vi.advanceTimersByTimeAsync(500);
    expect(recallMenu()).not.toBeNull();
    selection.removeAllRanges();
  });

  it("移动、滚动、短按和取消指针都取消长按，菜单滚动关闭且不会误撤回", async () => {
    vi.useFakeTimers();
    const view = await render(MomentPostCard, { post: commentPost() });
    const mine = view.get('[data-comment-id="mine"]');
    for (const cancel of [
      () => commentTouch(mine.element, "pointermove", 42, 40),
      () => document.dispatchEvent(new Event("scroll")),
      () => commentTouch(mine.element, "pointerup"),
      () => commentTouch(mine.element, "pointercancel"),
      () => commentTouch(mine.element, "lostpointercapture"),
    ]) {
      commentTouch(mine.element, "pointerdown");
      cancel();
      await vi.advanceTimersByTimeAsync(600);
      expect(recallMenu()).toBeNull();
    }
    await mine.trigger("contextmenu");
    document.dispatchEvent(new Event("scroll"));
    await flushPromises();
    expect(recallMenu()).toBeNull();
    expect(api.deleteMomentComment).not.toHaveBeenCalled();
  });

  it("账号或数据库切换使菜单失效，旧账号的撤回响应不更新当前页面", async () => {
    const view = await render(MomentPostCard, { post: commentPost() });
    const mine = view.get('[data-comment-id="mine"]');
    await mine.trigger("contextmenu");
    api.scope.database = {};
    await clickRecall();
    expect(api.deleteMomentComment).not.toHaveBeenCalled();
    await mine.trigger("contextmenu");
    const old = recallMenu()!.querySelector<HTMLButtonElement>("button")!;
    auth.accessToken = "token-b";
    await flushPromises();
    expect(recallMenu()).toBeNull();
    old.click();
    expect(api.deleteMomentComment).not.toHaveBeenCalled();
    await mine.trigger("contextmenu");
    const pending = deferred<MomentPost>();
    api.deleteMomentComment.mockReturnValueOnce(pending.promise);
    await clickRecall();
    auth.accessToken = "token-c";
    pending.resolve(post());
    await flushPromises();
    expect(view.emitted("updated")).toBeUndefined();
  });

  it("处理长按期间切换动态或卸载组件不会留下菜单，滑动预览也不允许操作", async () => {
    vi.useFakeTimers();
    const view = await render(MomentPostCard, { post: commentPost() });
    commentTouch(view.get('[data-comment-id="mine"]').element, "pointerdown");
    await view.setProps({ post: post({ ...commentPost(), id: "other" }) });
    await vi.advanceTimersByTimeAsync(600);
    expect(recallMenu()).toBeNull();
    commentTouch(view.get('[data-comment-id="mine"]').element, "pointerdown");
    view.unmount();
    await vi.advanceTimersByTimeAsync(600);
    expect(recallMenu()).toBeNull();
    const preview = await render(MomentPostCard, { post: commentPost() }, true);
    const mine = preview.get('[data-comment-id="mine"]');
    await mine.trigger("contextmenu");
    commentTouch(mine.element, "pointerdown");
    await vi.advanceTimersByTimeAsync(600);
    expect(recallMenu()).toBeNull();
    expect(mine.attributes("tabindex")).toBeUndefined();
    expect(api.deleteMomentComment).not.toHaveBeenCalled();
  });
});

describe("动态增量刷新", () => {
  it("短时间返回直接恢复已翻页列表和游标，不重复拉取首页", async () => {
    api.getMoments.mockResolvedValueOnce({ items: [post()], nextCursor: "page-2" })
      .mockResolvedValueOnce({ items: [post({ id: "post-b", createdAt: 90 })], nextCursor: "page-3" });
    const first = await render(MomentFeed);
    await first.get(".moment-load-more").trigger("click");
    await flushPromises();
    first.unmount();
    const returned = await render(MomentFeed);
    expect(api.getMoments).toHaveBeenCalledTimes(2);
    expect(returned.findAll(".moment-post")).toHaveLength(2);
    expect(returned.find(".moment-feed-loading").exists()).toBe(false);
    await returned.get(".moment-load-more").trigger("click");
    await flushPromises();
    expect(api.getMoments.mock.calls[2]?.[0].cursor).toBe("page-3");
  });
  it("长期返回仍显示本地列表，静默合并新帖；空列表同样缓存", async () => {
    vi.useFakeTimers();
    api.getMoments.mockResolvedValueOnce({ items: [post()], nextCursor: null });
    const first = await render(MomentFeed);
    first.unmount();
    vi.setSystemTime(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const pending = deferred<ReturnType<typeof syncResult>>();
    api.getMomentSync.mockReturnValueOnce(pending.promise);
    const returned = await render(MomentFeed);
    expect(returned.findAll(".moment-post")).toHaveLength(1);
    expect(returned.find(".moment-feed-loading").exists()).toBe(false);
    expect(api.getMoments).toHaveBeenCalledTimes(1);
    expect(api.getMomentSync.mock.calls[0]?.[0].after).toBe(position(post()));
    pending.resolve(syncResult({ items: [post({ id: "post-new", createdAt: 200 })] }));
    await flushPromises();
    expect(returned.findAll(".moment-post")).toHaveLength(2);
    returned.unmount();
    clearMomentFeedCache();
    const empty = await render(MomentFeed);
    empty.unmount();
    const count = api.getMoments.mock.calls.length;
    const again = await render(MomentFeed);
    expect(api.getMoments).toHaveBeenCalledTimes(count);
    expect(again.find(".moment-feed-empty").exists()).toBe(true);
  });
  it("伙伴分开缓存，动态变更保留本地历史，切换账号隔离列表", async () => {
    api.getMoments.mockResolvedValueOnce({ items: [post()], nextCursor: null });
    const first = await render(MomentFeed, { personaId: "persona-a" });
    first.unmount();
    const other = await render(MomentFeed, { personaId: "persona-b" });
    expect(other.findAll(".moment-post")).toHaveLength(0);
    other.unmount();
    const returned = await render(MomentFeed, { personaId: "persona-a" });
    expect(api.getMoments).toHaveBeenCalledTimes(2);
    expect(returned.findAll(".moment-post")).toHaveLength(1);
    returned.unmount();
    window.dispatchEvent(new Event("stellatalk:moments-changed"));
    const changed = await render(MomentFeed, { personaId: "persona-a" });
    expect(api.getMoments).toHaveBeenCalledTimes(2);
    expect(changed.findAll(".moment-post")).toHaveLength(1);
    changed.unmount();
    auth.user = { id: "account-b" };
    api.scope.accountId = "account-b";
    api.scope.database = {};
    auth.accessToken = "new-token";
    const switched = await render(MomentFeed, { personaId: "persona-a" });
    expect(api.getMoments).toHaveBeenCalledTimes(3);
    expect(switched.findAll(".moment-post")).toHaveLength(0);
  });
  it("新帖插入与刷新保留已翻页列表、下一页游标和评论草稿", async () => {
    api.getMoments
      .mockResolvedValueOnce({ items: [post()], nextCursor: "page-2" })
      .mockResolvedValueOnce({
        items: [post({ id: "post-b", createdAt: 90 })],
        nextCursor: "page-3",
      })
      .mockResolvedValueOnce({ items: [], nextCursor: null });
    api.getMomentSync.mockResolvedValueOnce(syncResult({ items: [post({ id: "post-c", createdAt: 110 })] }));
    const view = await render(MomentFeed);
    await view.get(".moment-load-more").trigger("click");
    await flushPromises();
    await view.get('[data-post-id="post-a"] [aria-label="评论这条动态"]').trigger("click");
    await view.get('[data-post-id="post-a"] textarea').setValue("还没写完");
    (view.vm as unknown as { insert: (post: MomentPost) => void }).insert(
      post({ id: "my-post", author: "user", createdAt: 120 }),
    );
    await view.get('[aria-label="刷新动态"]').trigger("click");
    await flushPromises();
    expect(view.findAll(".moment-post")).toHaveLength(4);
    expect((view.get('[data-post-id="post-a"] textarea').element as HTMLTextAreaElement).value).toBe(
      "还没写完",
    );
    await view.get(".moment-load-more").trigger("click");
    await flushPromises();
    expect(api.getMoments.mock.calls[2]?.[0].cursor).toBe("page-3");
    expect(api.getMomentSync.mock.calls[0]?.[0].after).toBe(position(post()));
  });
  it("每30秒增量同步最新动态和已有帖的修订，收到AI互动保留评论输入", async () => {
    vi.useFakeTimers();
    api.getMoments.mockResolvedValue({ items: [post()], nextCursor: null });
    api.getMomentSync.mockResolvedValue(syncResult({ updated: [
      post({
        version: 2,
        comments: [
          {
            id: "new",
            author: "ai",
            senderName: "小星",
            content: "我看到啦",
            createdAt: 3,
          },
        ],
        commentCount: 1,
      }),
    ] }));
    const view = await render(MomentFeed);
    await view.get('[aria-label="评论这条动态"]').trigger("click");
    await view.get("textarea").setValue("草稿");
    await vi.advanceTimersByTimeAsync(30000);
    await flushPromises();
    expect(api.getMomentSync).toHaveBeenCalledTimes(1);
    expect(api.getMomentSync.mock.calls[0]?.[0]).toMatchObject({ ids: ["post-a"], revisions: [0], after: position(post()) });
    expect(view.text()).toContain("我看到啦");
    expect((view.get("textarea").element as HTMLTextAreaElement).value).toBe(
      "草稿",
    );
  });
  it("旧轮询结果不会覆盖刚完成的点赞操作", async () => {
    const pending = deferred<ReturnType<typeof syncResult>>();
    api.getMoments.mockResolvedValue({ items: [post()], nextCursor: null });
    api.getMomentSync.mockReturnValueOnce(pending.promise);
    api.likeMoment.mockResolvedValue(
      post({ version: 3, liked: true, likeCount: 1 }),
    );
    const view = await render(MomentFeed);
    window.dispatchEvent(new Event("stellatalk:moments-arrived"));
    await flushPromises();
    await view.get('[aria-label="喜欢这条动态"]').trigger("click");
    await flushPromises();
    pending.resolve(syncResult({ updated: [post({ version: 2, liked: false })] }));
    await flushPromises();
    expect(view.get('[aria-label="取消喜欢"]').attributes("aria-pressed")).toBe(
      "true",
    );
  });
  it("修订号优先于编辑版本，并携带已知修订以避免重传图片", async () => {
    api.getMoments.mockResolvedValue({
      items: [post({ version: 10, revision: 3 })],
      nextCursor: null,
    });
    api.getMomentSync.mockResolvedValue(syncResult({ updated: [
      post({ version: 1, revision: 4, content: "新的伙伴互动" }),
    ] }));
    const view = await render(MomentFeed);
    window.dispatchEvent(new Event("stellatalk:moments-arrived"));
    await flushPromises();
    expect(api.getMomentSync.mock.calls[0]?.[0].revisions).toEqual([3]);
    expect(view.text()).toContain("新的伙伴互动");
  });
  it("提交评论后约5秒刷新，不等待常规轮询", async () => {
    vi.useFakeTimers();
    api.getMoments.mockResolvedValue({ items: [post()], nextCursor: null });
    api.commentMoment.mockResolvedValue(
      post({
        version: 2,
        commentCount: 1,
        comments: [
          { id: "c1", author: "user", content: "期待你的回复", createdAt: 101 },
        ],
      }),
    );
    const view = await render(MomentFeed);
    await view.get('[aria-label="评论这条动态"]').trigger("click");
    await view.get("textarea").setValue("期待你的回复");
    await view.get(".moment-comment-form").trigger("submit");
    await flushPromises();
    await vi.advanceTimersByTimeAsync(4999);
    expect(api.getMomentSync).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(api.getMomentSync).toHaveBeenCalledTimes(1);
  });
  it("页面预览不读取也不轮询", async () => {
    vi.useFakeTimers();
    await render(MomentFeed, {}, true);
    await vi.advanceTimersByTimeAsync(30000);
    expect(api.getMoments).not.toHaveBeenCalled();
    expect(api.getMomentSync).not.toHaveBeenCalled();
  });
  it("聊天活跃、离线或页面隐藏时不轮询，恢复后继续批量更新", async () => {
    vi.useFakeTimers();
    api.getMoments.mockResolvedValue({ items: [post()], nextCursor: null });
    await render(MomentFeed);
    chatRuntime.active.chat = {
      personaId: "persona-a",
      round: 1,
      calls: 0,
      tokens: 0,
      phase: "requesting",
    };
    await vi.advanceTimersByTimeAsync(30000);
    expect(api.getMomentSync).not.toHaveBeenCalled();
    delete chatRuntime.active.chat;
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(30000);
    expect(api.getMomentSync).not.toHaveBeenCalled();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await vi.advanceTimersByTimeAsync(30000);
    expect(api.getMomentSync).not.toHaveBeenCalled();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    await vi.advanceTimersByTimeAsync(30000);
    expect(api.getMomentSync).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });
  it("静默加入新帖和删除旧帖，同时保留评论草稿与分页游标", async () => {
    api.getMoments.mockResolvedValueOnce({ items: [post(), post({ id: "removed", createdAt: 90 })], nextCursor: "older" });
    api.getMomentSync.mockResolvedValueOnce(syncResult({
      items: [post({ id: "new", createdAt: 200 })], deletedIds: ["removed"],
    }));
    const view = await render(MomentFeed);
    await view.get('[data-post-id="post-a"] [aria-label="评论这条动态"]').trigger("click");
    await view.get('[data-post-id="post-a"] textarea').setValue("静默更新时还在写");
    window.dispatchEvent(new Event("stellatalk:moments-arrived"));
    await flushPromises();
    expect(view.find('[data-post-id="new"]').exists()).toBe(true);
    expect(view.find('[data-post-id="removed"]').exists()).toBe(false);
    expect((view.get('[data-post-id="post-a"] textarea').element as HTMLTextAreaElement).value).toBe("静默更新时还在写");
    expect(view.find(".moment-new-notice").exists()).toBe(false);
    expect(readMomentFeedCache()?.nextCursor).toBe("older");
    expect(api.getMoments).toHaveBeenCalledTimes(1);
  });
  it("超过三页的新帖积压保留续传游标，中途本地发布也不提前推进同步边界", async () => {
    api.getMoments.mockResolvedValueOnce({ items: [post()], nextCursor: "older" });
    api.getMomentSync
      .mockResolvedValueOnce(syncResult({ items: [post({ id: "new-5", createdAt: 500 })], nextCursor: "sync-1" }))
      .mockResolvedValueOnce(syncResult({ items: [post({ id: "new-4", createdAt: 400 })], nextCursor: "sync-2" }))
      .mockResolvedValueOnce(syncResult({ items: [post({ id: "new-3", createdAt: 300 })], nextCursor: "sync-3" }));
    const view = await render(MomentFeed);
    window.dispatchEvent(new Event("stellatalk:moments-arrived"));
    await flushPromises();
    expect(api.getMomentSync).toHaveBeenCalledTimes(3);
    expect(api.getMomentSync.mock.calls.slice(0, 3).map((call) => call[0].after)).toEqual(Array(3).fill(position(post())));
    expect(api.getMomentSync.mock.calls.slice(0, 3).map((call) => call[0].cursor)).toEqual([null, "sync-1", "sync-2"]);
    expect(readMomentFeedCache()).toMatchObject({ syncAfter: position(post()), syncCursor: "sync-3", syncHead: position(post({ id: "new-5", createdAt: 500 })), nextCursor: "older" });
    (view.vm as unknown as { insert: (value: MomentPost) => void }).insert(post({ id: "my-newest", author: "user", createdAt: 1000 }));
    expect(readMomentFeedCache()?.syncAfter).toBe(position(post()));
    view.unmount();
    api.getMomentSync.mockResolvedValueOnce(syncResult({ items: [post({ id: "new-2", createdAt: 200 })] }));
    const returned = await render(MomentFeed);
    expect(api.getMoments).toHaveBeenCalledTimes(1);
    expect(api.getMomentSync.mock.calls[3]?.[0]).toMatchObject({ after: position(post()), cursor: "sync-3" });
    expect(returned.findAll(".moment-post")).toHaveLength(6);
    expect(readMomentFeedCache()).toMatchObject({ syncAfter: position(post({ id: "new-5", createdAt: 500 })), syncCursor: null, syncHead: null });
  });
  it("同步失败保持本地列表及待续游标，重试不跳过缺失页", async () => {
    api.getMoments.mockResolvedValueOnce({ items: [post()], nextCursor: null });
    api.getMomentSync
      .mockResolvedValueOnce(syncResult({ items: [post({ id: "new", createdAt: 300 })], nextCursor: "resume" }))
      .mockRejectedValueOnce(new Error("离线了"));
    const view = await render(MomentFeed);
    window.dispatchEvent(new Event("stellatalk:moments-arrived"));
    await flushPromises();
    expect(view.find(".moment-feed-error").exists()).toBe(false);
    expect(view.findAll(".moment-post")).toHaveLength(2);
    expect(readMomentFeedCache()).toMatchObject({ syncAfter: position(post()), syncCursor: "resume" });
    await view.get('[aria-label="刷新动态"]').trigger("click");
    await flushPromises();
    expect(api.getMomentSync.mock.calls[2]?.[0]).toMatchObject({ after: position(post()), cursor: "resume" });
  });
  it("空首页尚未完成积压同步时重挂载，显式空边界不会被缓存新帖替换", async () => {
    api.getMomentSync
      .mockResolvedValueOnce(syncResult({ items: [post({ id: "new-3", createdAt: 300 })], nextCursor: "pending-1" }))
      .mockResolvedValueOnce(syncResult({ items: [post({ id: "new-2", createdAt: 200 })], nextCursor: "pending-2" }))
      .mockResolvedValueOnce(syncResult({ items: [post({ id: "new-1", createdAt: 100 })], nextCursor: "pending-3" }));
    const view = await render(MomentFeed);
    window.dispatchEvent(new Event("stellatalk:moments-arrived"));
    await flushPromises();
    expect(readMomentFeedCache()).toMatchObject({ syncAfter: null, syncCursor: "pending-3", syncHead: position(post({ id: "new-3", createdAt: 300 })) });
    view.unmount();
    await render(MomentFeed);
    expect(api.getMoments).toHaveBeenCalledTimes(1);
    expect(api.getMomentSync.mock.calls[3]?.[0]).toMatchObject({ after: null, cursor: "pending-3" });
  });
  it("详情页仅增量同步本帖互动，不请求其他动态", async () => {
    api.getMoment.mockResolvedValue(post());
    const view = await render(MomentFeed, { postId: "post-a" });
    api.getMomentSync.mockResolvedValueOnce(syncResult({ updated: [post({ revision: 2, content: "详情更新" })] }));
    window.dispatchEvent(new Event("stellatalk:moments-arrived"));
    await flushPromises();
    expect(api.getMomentSync.mock.calls[0]?.[0]).toMatchObject({ updatesOnly: true, ids: ["post-a"] });
    expect(api.getMoments).not.toHaveBeenCalled();expect(view.text()).toContain("详情更新");
  });
  it("退出或切换账号后忽略旧账号未完成的静默结果", async () => {
    const pending = deferred<ReturnType<typeof syncResult>>();
    api.getMoments.mockResolvedValueOnce({ items: [post()], nextCursor: null });
    api.getMomentSync.mockReturnValueOnce(pending.promise);
    const view = await render(MomentFeed);
    window.dispatchEvent(new Event("stellatalk:moments-arrived"));
    await flushPromises();
    auth.user = { id: "account-b" };api.scope.accountId = "account-b";api.scope.database = {};auth.accessToken = "token-b";
    await flushPromises();
    pending.resolve(syncResult({ items: [post({ id: "old-account", createdAt: 300 })] }));
    await flushPromises();
    expect(view.findAll(".moment-post")).toHaveLength(0);
    expect(readMomentFeedCache()?.posts).toEqual([]);
  });
});

describe("共享动态图片处理", () => {
  it("复用压缩预算并包含已有图片张数", async () => {
    const file = new File(["image"], "photo.png", { type: "image/png" });
    await prepareMomentImages([file]);
    expect(api.prepareCover).toHaveBeenCalledWith(file, {
      maxLength: MAX_MOMENT_IMAGE_LENGTH,
    });
    await expect(
      prepareMomentImages([file], {
        existing: Array.from({ length: 3 }, () => ({
          type: "image",
          url: picture,
        })),
      }),
    ).rejects.toThrow("最多添加");
  });
  it("拒绝超预算结果，处理期间取消不返回图片", async () => {
    const file = new File(["image"], "photo.png", { type: "image/png" });
    api.prepareCover.mockResolvedValueOnce(
      "x".repeat(MAX_MOMENT_IMAGE_LENGTH + 1),
    );
    await expect(prepareMomentImages([file])).rejects.toThrow("过大");
    const pending = deferred<string>();
    api.prepareCover.mockReturnValueOnce(pending.promise);
    const controller = new AbortController();
    const promise = prepareMomentImages([file], { signal: controller.signal });
    controller.abort();
    pending.resolve(picture);
    await expect(promise).rejects.toThrow();
  });
});
