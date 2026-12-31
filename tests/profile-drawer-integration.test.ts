import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { reactive } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import ProfileDrawer from "../src/components/ProfileDrawer.vue";
import { authState } from "../src/core/auth/session";

const api = vi.hoisted(() => ({
  stats: vi.fn(),
  avatar: vi.fn(),
  cover: vi.fn(),
  scope: { accountId: "account-a", database: {} },
}));
const workspace = reactive({
  ready: true,
  settings: {
    userName: "我的昵称",
    userSignature: "今天也会有好事",
    userAvatar: "我",
    userCover: "",
    layoutSize: "compact",
    theme: "light",
  },
  setSettings: vi.fn(),
  notify: vi.fn(),
});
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
  activeAccountId: () => api.scope.accountId,
  db: {
    settings: {
      get db() {
        return api.scope.database;
      },
    },
  },
}));
vi.mock("../src/stores/workspace", () => ({
  useWorkspaceStore: () => workspace,
}));
vi.mock("../src/core/moments", () => ({ getMomentStats: api.stats }));
vi.mock("../src/core/media/avatar", () => ({
  prepareAvatar: api.avatar,
  isAvatarImage: (value: string) => value.startsWith("data:image/"),
  validateAvatar: () => true,
}));
vi.mock("../src/core/media/background", async (original) => ({
  ...(await original<typeof import("../src/core/media/background")>()),
  prepareBackground: api.cover,
}));
vi.mock("../src/core/announcements", () => ({
  announcementState: { unreadCount: 2 },
}));

const auth = authState as {
  status: string;
  user: { id: string } | null;
  accessToken: string | null;
};
let wrapper: VueWrapper | undefined;
let opener: HTMLButtonElement;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(auth, {
    status: "authenticated",
    user: { id: "account-a" },
    accessToken: "token-a",
  });
  Object.assign(api.scope, { accountId: "account-a", database: {} });
  Object.assign(workspace.settings, {
    userName: "我的昵称",
    userSignature: "今天也会有好事",
    userAvatar: "我",
    userCover: "",
  });
  workspace.ready = true;
  api.stats.mockResolvedValue({
    postCount: 12,
    imageCount: 7,
    commentCount: 31,
  });
  api.avatar.mockResolvedValue("data:image/png;base64,avatar");
  api.cover.mockResolvedValue("data:image/png;base64,cover");
  workspace.setSettings.mockImplementation(async (value) =>
    Object.assign(workspace.settings, value),
  );
  opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});
async function open(
  props: { openingOffset?: number; suspended?: boolean } = {},
  preview = false,
) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      "/",
      "/moments",
      "/settings/agent-tools",
      "/announcements",
      "/settings/personas",
      "/settings/connections",
      "/tasks",
      "/settings/data",
    ].map((path) => ({ path, component: { template: "<div />" } })),
  });
  await router.push("/");
  wrapper = mount(ProfileDrawer, {
    attachTo: document.body,
    props,
    global: {
      plugins: [router],
      provide: { "stellatalk:swipe-preview": preview },
    },
  });
  await flushPromises();
  return { drawer: wrapper, router };
}
async function edit() {
  const button = document.querySelector<HTMLButtonElement>(
    ".profile-avatar-link",
  )!;
  button.focus();
  button.click();
  await flushPromises();
  return button;
}
function file(label: string) {
  const input = document.querySelector<HTMLInputElement>(
    `input[aria-label="${label}"]`,
  )!;
  Object.defineProperty(input, "files", {
    value: [new File(["image"], "image.png", { type: "image/png" })],
    configurable: true,
  });
  input.dispatchEvent(new Event("change"));
}
function escape() {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
}

describe("个人抽屉中的动态统计", () => {
  it("显示真实统计和公告未读数，设置只保留一个入口", async () => {
    await open();
    expect(
      [...document.querySelectorAll(".profile-stats strong")].map(
        (el) => el.textContent,
      ),
    ).toEqual(["12", "7", "31"]);
    expect(document.querySelector(".profile-unread")?.textContent).toBe("2");
    expect(document.querySelectorAll('a[href="/settings/data"]')).toHaveLength(
      1,
    );
  });
  it("手势预览不请求，确认打开后只加载一次", async () => {
    const { drawer } = await open({ openingOffset: -300 });
    expect(api.stats).not.toHaveBeenCalled();
    await drawer.setProps({ openingOffset: 0 });
    expect(api.stats).not.toHaveBeenCalled();
    await drawer.setProps({ openingOffset: undefined });
    await flushPromises();
    expect(api.stats).toHaveBeenCalledTimes(1);
  });
  it("注入的页面预览不发请求", async () => {
    await open({}, true);
    expect(api.stats).not.toHaveBeenCalled();
  });
  it("失败显示未知而非零，可以重试恢复", async () => {
    api.stats.mockRejectedValueOnce(new Error("offline"));
    await open();
    expect(document.querySelector(".profile-stats strong")?.textContent).toBe(
      "—",
    );
    document.querySelector<HTMLButtonElement>(".profile-stats-retry")!.click();
    await flushPromises();
    expect(api.stats).toHaveBeenCalledTimes(2);
    expect(document.querySelector(".profile-stats-retry")).toBeNull();
  });
  it("切换令牌时丢弃旧请求，保留新请求的结果", async () => {
    const old = deferred<{
      postCount: number;
      imageCount: number;
      commentCount: number;
    }>();
    api.stats.mockReturnValueOnce(old.promise);
    await open();
    auth.accessToken = "token-b";
    await flushPromises();
    old.resolve({ postCount: 999, imageCount: 999, commentCount: 999 });
    await flushPromises();
    expect(api.stats).toHaveBeenCalledTimes(2);
    expect(document.querySelector(".profile-stats strong")?.textContent).toBe(
      "12",
    );
  });
  it("关闭后不接受仍在途的统计结果", async () => {
    const pending = deferred<{
      postCount: number;
      imageCount: number;
      commentCount: number;
    }>();
    api.stats.mockReturnValueOnce(pending.promise);
    await open();
    document.querySelector<HTMLButtonElement>(".profile-dismiss")!.click();
    pending.resolve({ postCount: 99, imageCount: 99, commentCount: 99 });
    await flushPromises();
    expect(document.querySelector(".profile-stats strong")?.textContent).toBe(
      "—",
    );
  });
});

describe("抽屉原地编辑资料", () => {
  it("头像和编辑按钮原地编辑，约束焦点，返回只关编辑并恢复触发点", async () => {
    const { drawer, router } = await open();
    const trigger = await edit();
    expect(router.currentRoute.value.path).toBe("/");
    expect(drawer.emitted("close")).toBeUndefined();
    expect(
      document.querySelector(".profile-backdrop")?.hasAttribute("inert"),
    ).toBe(true);
    const dialog = document.querySelector<HTMLElement>(".dialog")!;
    expect(document.activeElement).toBe(dialog);
    opener.focus();
    expect(document.activeElement).toBe(dialog);
    escape();
    await flushPromises();
    expect(document.querySelector(".dialog")).toBeNull();
    expect(drawer.emitted("close")).toBeUndefined();
    expect(document.activeElement).toBe(trigger);
    document.querySelector<HTMLButtonElement>(".profile-avatar-link")!.click();
    await flushPromises();
    expect(document.querySelector(".dialog")).not.toBeNull();
  });
  it("头像、昵称、签名和封面统一保存", async () => {
    await open();
    await edit();
    const name = document.querySelector<HTMLInputElement>(
      '[aria-label="我的昵称"]',
    )!;
    name.value = "  新昵称  ";
    name.dispatchEvent(new Event("input", { bubbles: true }));
    const signature = document.querySelector<HTMLTextAreaElement>(
      '[aria-label="我的个性签名"]',
    )!;
    signature.value = "  新签名  ";
    signature.dispatchEvent(new Event("input", { bubbles: true }));
    file("我的头像文件");
    await flushPromises();
    file("我的主页封面文件");
    await flushPromises();
    document
      .querySelector(".my-profile-form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(workspace.setSettings).toHaveBeenCalledWith({
      userName: "新昵称",
      userSignature: "新签名",
      userAvatar: "data:image/png;base64,avatar",
      userCover: "data:image/png;base64,cover",
    });
    expect(document.querySelector(".dialog")).toBeNull();
    expect(document.querySelector("#profile-name")?.textContent).toBe("新昵称");
  });
  it("取消后重新打开不会接受上次未完成的图片解码", async () => {
    const pending = deferred<string>();
    api.avatar.mockReturnValueOnce(pending.promise);
    await open();
    await edit();
    file("我的头像文件");
    await flushPromises();
    escape();
    await flushPromises();
    await edit();
    pending.resolve("data:image/png;base64,stale");
    await flushPromises();
    document
      .querySelector(".my-profile-form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(workspace.setSettings).toHaveBeenCalledWith(
      expect.objectContaining({ userAvatar: "我" }),
    );
  });
  it("图片解码时切换账号关闭编辑，旧结果不保存也不提示", async () => {
    const pending = deferred<string>();
    api.cover.mockReturnValueOnce(pending.promise);
    await open();
    await edit();
    file("我的主页封面文件");
    auth.user = { id: "account-b" };
    api.scope.accountId = "account-b";
    api.scope.database = {};
    await flushPromises();
    pending.resolve("data:image/png;base64,stale");
    await flushPromises();
    expect(document.querySelector(".dialog")).toBeNull();
    expect(workspace.setSettings).not.toHaveBeenCalled();
    expect(workspace.notify).not.toHaveBeenCalled();
  });
  it("外部确认弹窗暂停抽屉时关闭内层编辑并让出焦点", async () => {
    const { drawer } = await open();
    await edit();
    await drawer.setProps({ suspended: true });
    await flushPromises();
    expect(document.querySelector(".dialog")).toBeNull();
    opener.focus();
    expect(document.activeElement).toBe(opener);
    escape();
    expect(drawer.emitted("close")).toBeUndefined();
  });
  it("抽屉关闭前开始的封面解码不能保存到变化后的数据库", async () => {
    const pending = deferred<string>();
    api.cover.mockReturnValueOnce(pending.promise);
    await open();
    file("个人封面文件");
    api.scope.database = {};
    pending.resolve("data:image/png;base64,stale");
    await flushPromises();
    expect(workspace.setSettings).not.toHaveBeenCalled();
    expect(workspace.notify).not.toHaveBeenCalled();
  });
});
