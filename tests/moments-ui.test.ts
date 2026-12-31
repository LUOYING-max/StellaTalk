import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { reactive } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import MomentPostCard from "../src/components/MomentPostCard.vue";
import MomentFeed from "../src/components/MomentFeed.vue";
import MomentSettings from "../src/components/MomentSettings.vue";
import MomentMediaArguments from "../src/components/MomentMediaArguments.vue";
import ProfileEditor from "../src/components/ProfileEditor.vue";
import PersonaProfileView from "../src/views/moments/PersonaProfileView.vue";
import MomentsView from "../src/views/moments/MomentsView.vue";
import { clearMomentFeedCache } from "../src/core/moments/feed-cache";
import type { MomentConfig, MomentPost } from "../src/core/moments/types";
import type { Persona } from "../src/data/models";

const api = vi.hoisted(() => ({
  getMoments: vi.fn(),
  getMoment: vi.fn(),
  getMomentSync: vi.fn(),
  getMomentStats: vi.fn(),
  loadMomentConfigs: vi.fn(),
  saveMomentConfig: vi.fn(),
  publishMoment: vi.fn(),
  deleteMoment: vi.fn(),
  likeMoment: vi.fn(),
  commentMoment: vi.fn(),
  deleteMomentComment: vi.fn(),
  markMomentRead: vi.fn(),
}));
const platform = vi.hoisted(() => ({
  status: vi.fn(),
  request: vi.fn(),
  settings: vi.fn(),
  servers: vi.fn(),
  tools: vi.fn(),
}));
const workspace = reactive({
  settings: {
    userName: "我的昵称",
    userSignature: "今天也会有好事",
    userAvatar: "我",
    userCover: "",
  },
  personas: [] as Persona[],
  connections: [] as { id: string; enabled: boolean }[],
  schedules: [],
  setSettings: vi.fn(),
  notify: vi.fn(),
  createChat: vi.fn(),
});
vi.mock("../src/core/moments", () => api);
vi.mock("../src/stores/workspace", () => ({
  useWorkspaceStore: () => workspace,
}));
vi.mock("../src/core/announcements", () => ({
  announcementState: { unreadCount: 0 },
}));
vi.mock("../src/core/platform/notifications", () => ({
  getTaskNotificationStatus: platform.status,
  requestSystemNotificationPermission: platform.request,
  openTaskNotificationSettings: platform.settings,
}));
vi.mock("../src/core/agent/mcp", () => ({
  listMcpServers: platform.servers,
  listMcpTools: platform.tools,
}));

const wrappers: VueWrapper[] = [];
function post(patch: Partial<MomentPost> = {}): MomentPost {
  return {
    id: "post-a",
    personaId: "persona-a",
    senderName: "伙伴",
    avatar: "星",
    content: "今天想和你分享一点小事。",
    media: [],
    createdAt: 1_800_000_000_000,
    liked: false,
    likeCount: 0,
    comments: [],
    commentCount: 0,
    readAt: null,
    mediaStatus: "none",
    mediaError: "",
    ...patch,
  };
}
function persona(): Persona {
  return {
    id: "persona-a",
    name: "伙伴",
    avatar: "星",
    description: "温柔的陪伴",
    systemPrompt: "人格",
    connectionId: "connection-a",
    model: "model",
    temperature: 0.7,
    maxOutputTokens: 2000,
    memoryEnabled: true,
    agent: { enabled: true, tools: ["mcp:allowed"], maxToolCalls: 3 },
    createdAt: 1,
    updatedAt: 1,
  };
}
function config(): MomentConfig {
  return {
    personaId: "persona-a",
    version: 1,
    enabled: true,
    dailyLimit: 1,
    timezone: "Asia/Shanghai",
    quietStart: "23:00",
    quietEnd: "08:00",
    mediaPolicy: "mixed",
    notificationsEnabled: true,
    nextPublishAt: 0,
    lastPublishedAt: 0,
    publishedToday: 0,
    lastOutcome: "",
    errorMessage: "",
    mediaStatus: "none",
  };
}
function render(
  component: Parameters<typeof mount>[0],
  options: Record<string, unknown> = {},
) {
  const wrapper = mount(component, {
    global: {
      stubs: {
        RouterLink: { template: "<a><slot /></a>" },
        AppDialog: {
          template: '<section><slot /><slot name="footer" /></section>',
        },
      },
    },
    ...options,
  });
  wrappers.push(wrapper);
  return wrapper;
}
beforeEach(() => {
  clearMomentFeedCache();
  vi.clearAllMocks();
  workspace.personas = [persona()];
  workspace.connections = [{ id: "connection-a", enabled: true }];
  workspace.settings = {
    userName: "我的昵称",
    userSignature: "今天也会有好事",
    userAvatar: "我",
    userCover: "",
  };
  api.getMomentSync.mockResolvedValue({ items: [], nextCursor: null, updated: [], deletedIds: [] });
  api.getMoments.mockResolvedValue({ items: [], nextCursor: null });
  api.getMoment.mockResolvedValue(post());
  api.getMomentStats.mockResolvedValue({
    postCount: 2,
    imageCount: 1,
    commentCount: 3,
  });
  api.loadMomentConfigs.mockResolvedValue([config()]);
  api.saveMomentConfig.mockImplementation(async (_id, input) => ({
    ...config(),
    ...input,
    version: 2,
  }));
  api.publishMoment.mockResolvedValue({ config: config(), post: post() });
  api.markMomentRead.mockResolvedValue(undefined);
  platform.status.mockResolvedValue({ permission: "default" });
  platform.request.mockResolvedValue("granted");
  platform.settings.mockResolvedValue(true);
  platform.servers.mockResolvedValue([]);
  platform.tools.mockResolvedValue([]);
  workspace.setSettings.mockResolvedValue(undefined);
  workspace.createChat.mockResolvedValue({ id: "chat-a" });
});
afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
});

describe("动态卡片交互", () => {
  it("动态图片打开统一媒体预览，并传递原图地址和描述", async () => {
    const view = render(MomentPostCard, {
      props: {
        post: post({
          media: [
            {
              type: "image",
              url: "https://example.com/original.png",
              alt: "午后的风景",
            },
          ],
        }),
      },
      global: {
        stubs: {
          RouterLink: { template: "<a><slot /></a>" },
          SourceMediaPreview: {
            name: "SourceMediaPreview",
            props: ["source", "name"],
            emits: ["close"],
            template:
              '<div class="preview-stub"><button @click="$emit(\'close\')">返回</button></div>',
          },
        },
      },
    });
    await view.get('[aria-label="查看图片1"]').trigger("click");
    expect(
      view.getComponent({ name: "SourceMediaPreview" }).props(),
    ).toMatchObject({
      source: "https://example.com/original.png",
      name: "午后的风景",
    });
    await view.get(".preview-stub button").trigger("click");
    expect(view.find(".preview-stub").exists()).toBe(false);
  });
  it("动态菜单只保留删除，点卡片外或Escape关闭，删除仍需确认", async () => {
    const view = render(MomentPostCard, {
      props: { post: post() },
      attachTo: document.body,
    });
    const trigger = view.get(".moment-menu > button");
    await trigger.trigger("click");
    expect(view.get(".moment-menu-popover").findAll("button")).toHaveLength(1);
    expect(view.find('[aria-label="关闭动态菜单"]').exists()).toBe(false);
    document.body.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true }),
    );
    await flushPromises();
    expect(view.find(".moment-menu-popover").exists()).toBe(false);
    await trigger.trigger("click");
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await flushPromises();
    expect(view.find(".moment-menu-popover").exists()).toBe(false);
    expect(document.activeElement).toBe(trigger.element);
    await trigger.trigger("click");
    await view.get(".moment-menu-popover button").trigger("click");
    expect(view.text()).toContain("动态、图片和评论会一起删除。");
    expect(api.deleteMoment).not.toHaveBeenCalled();
  });
  it("喜欢请求进行时禁用按钮，成功后返回最新动态", async () => {
    let resolve!: (value: MomentPost) => void;
    api.likeMoment.mockReturnValue(
      new Promise<MomentPost>((done) => {
        resolve = done;
      }),
    );
    const view = render(MomentPostCard, { props: { post: post() } });
    await view.get('[aria-label="喜欢这条动态"]').trigger("click");
    await view.get('[aria-label="喜欢这条动态"]').trigger("click");
    expect(api.likeMoment).toHaveBeenCalledTimes(1);
    expect(
      view.get('[aria-label="喜欢这条动态"]').attributes("disabled"),
    ).toBeDefined();
    const updated = post({ liked: true, likeCount: 1 });
    resolve(updated);
    await flushPromises();
    expect(view.emitted("updated")?.[0]).toEqual([updated]);
  });

  it("评论失败保留输入与请求标识，重试成功后清空", async () => {
    api.commentMoment
      .mockRejectedValueOnce(new Error("网络暂不可用"))
      .mockResolvedValueOnce(
        post({
          comments: [
            { id: "c1", author: "user", content: "很喜欢", createdAt: 1 },
          ],
          commentCount: 1,
        }),
      );
    const view = render(MomentPostCard, {
      props: { post: post(), detail: true },
    });
    await view.get("textarea").setValue("  很喜欢  ");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(view.get('[role="alert"]').text()).toContain("网络暂不可用");
    expect((view.get("textarea").element as HTMLTextAreaElement).value).toBe(
      "  很喜欢  ",
    );
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(api.commentMoment.mock.calls[0]?.[2]).toBe(
      api.commentMoment.mock.calls[1]?.[2],
    );
    expect(api.commentMoment.mock.calls[0]?.slice(0, 2)).toEqual([
      "post-a",
      "很喜欢",
    ]);
    expect((view.get("textarea").element as HTMLTextAreaElement).value).toBe(
      "",
    );
  });

  it("拒绝不安全图片地址、显示失效图片回退，长正文可展开", async () => {
    const view = render(MomentPostCard, {
      props: {
        post: post({
          content: "长".repeat(800),
          media: [
            { type: "image", url: "javascript:alert(1)" },
            { type: "image", url: "https://example.com/image.png" },
          ],
        }),
      },
    });
    expect(view.findAll("img")).toHaveLength(1);
    expect(view.text()).toContain("图片暂不可用");
    await view.get("img").trigger("error");
    expect(view.findAll("img")).toHaveLength(0);
    await view.get(".moment-text-action").trigger("click");
    expect(view.get(".moment-content").text()).toHaveLength(800);
  });
});

describe("动态读取与预览", () => {
  it("动态首页不显示右上角设置入口", async () => {
    const router = createRouter({ history: createMemoryHistory(),
      routes: [{ path: "/moments", component: { template: "<div />" } }] });
    await router.push("/moments");
    const view = render(MomentsView, { global: { plugins: [router] } });
    await flushPromises();
    expect(view.find('[aria-label="编辑空间资料"]').exists()).toBe(false);
    expect(view.find(".moments-space-topbar a").exists()).toBe(false);
    expect(view.find('[aria-label="查看我的资料"]').exists()).toBe(true);
  });
  it("详情仅保留返回动态和正文，失败仍可重试，首页刷新保留", async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/moments/:id", component: { template: "<div />" } },
        { path: "/moments", component: { template: "<div />" } },
        { path: "/personas/:id", component: { template: "<div />" } },
      ],
    });
    await router.push("/moments/post-a");
    api.getMoment.mockRejectedValueOnce(new Error("暂不可用"));
    const view = render(MomentsView, { global: { plugins: [router] } });
    await flushPromises();
    expect(view.get(".moment-back").text()).toBe("返回动态");
    expect(view.text()).not.toContain("动态详情");
    expect(view.text()).not.toContain("这一刻，和你分享。");
    expect(view.find(".moment-feed-toolbar").exists()).toBe(false);
    await view.get(".moment-feed-error button").trigger("click");
    await flushPromises();
    expect(view.get(".moment-post").text()).toContain(
      "今天想和你分享一点小事。",
    );
    await router.push("/moments");
    await flushPromises();
    expect(view.find('[aria-label="刷新动态"]').exists()).toBe(true);
  });
  it("刷新失败后的重试仍同步最新动态，不误用历史下一页游标", async () => {
    api.getMoments
      .mockResolvedValueOnce({ items: [post()], nextCursor: "next" });
    api.getMomentSync.mockRejectedValueOnce(new Error("暂不可用"))
      .mockResolvedValueOnce({ items: [], nextCursor: null, updated: [post({ content: "新的首页内容" })], deletedIds: [] });
    const view = render(MomentFeed);
    await flushPromises();
    await view.get('[aria-label="刷新动态"]').trigger("click");
    await flushPromises();
    await view.get(".moment-feed-error button").trigger("click");
    await flushPromises();
    expect(api.getMoments).toHaveBeenCalledTimes(1);
    expect(api.getMomentSync.mock.calls[1]?.[0].cursor).toBeNull();
    expect(view.text()).toContain("新的首页内容");
  });

  it("分页结果去重，并保留新的动态内容", async () => {
    api.getMoments
      .mockResolvedValueOnce({ items: [post()], nextCursor: "next-page" })
      .mockResolvedValueOnce({
        items: [post({ content: "更新内容" }), post({ id: "post-b" })],
        nextCursor: null,
      });
    const view = render(MomentFeed);
    await flushPromises();
    await view.get(".moment-load-more").trigger("click");
    await flushPromises();
    expect(view.findAll(".moment-post")).toHaveLength(2);
    expect(view.text()).toContain("更新内容");
    expect(api.getMoments.mock.calls[1]?.[0].cursor).toBe("next-page");
  });

  it("切换伙伴后忽略先前未完成的读取", async () => {
    let resolve!: (value: { items: MomentPost[]; nextCursor: null }) => void;
    api.getMoments
      .mockReturnValueOnce(
        new Promise((done) => {
          resolve = done;
        }),
      )
      .mockResolvedValueOnce({
        items: [
          post({
            id: "new-post",
            personaId: "persona-b",
            senderName: "新伙伴",
          }),
        ],
        nextCursor: null,
      });
    const view = mount(MomentFeed, {
      props: { personaId: "persona-a" },
      global: { stubs: { RouterLink: { template: "<a><slot /></a>" } } },
    });
    wrappers.push(view);
    await flushPromises();
    await view.setProps({ personaId: "persona-b" });
    await flushPromises();
    resolve({ items: [post()], nextCursor: null });
    await flushPromises();
    expect(view.findAll(".moment-post")).toHaveLength(1);
    expect(view.text()).toContain("新伙伴");
  });

  it("新动态通知自动静默合并，保留已翻页列表和评论草稿", async () => {
    api.getMoments
      .mockResolvedValueOnce({ items: [post()], nextCursor: "next" })
      .mockResolvedValueOnce({
        items: [post({ id: "post-b" })],
        nextCursor: null,
      });
    api.getMomentSync.mockResolvedValueOnce({ items: [post({ id: "post-new", createdAt: 1_800_000_100_000 })], nextCursor: null, updated: [], deletedIds: [] });
    const view = render(MomentFeed);
    await flushPromises();
    await view.get(".moment-load-more").trigger("click");
    await flushPromises();
    await view.get('[data-post-id="post-a"] [aria-label="评论这条动态"]').trigger("click");
    await view.get('[data-post-id="post-a"] textarea').setValue("还没写完的评论");
    window.dispatchEvent(new Event("stellatalk:moments-arrived"));
    await flushPromises();
    expect(api.getMoments).toHaveBeenCalledTimes(2);
    expect(view.findAll(".moment-post")).toHaveLength(3);
    expect((view.get('[data-post-id="post-a"] textarea').element as HTMLTextAreaElement).value).toBe(
      "还没写完的评论",
    );
    expect(view.find(".moment-new-notice").exists()).toBe(false);
  });

  it("滑动预览不读取接口，也不触发通知权限或发布", async () => {
    const global = {
      provide: { "stellatalk:swipe-preview": true },
      stubs: { RouterLink: { template: "<a><slot /></a>" }, AppDialog: true },
    };
    render(MomentFeed, { global });
    const settings = render(MomentSettings, {
      props: { persona: persona() },
      global,
    });
    await settings.get(".moment-settings-toggle").trigger("click");
    await flushPromises();
    expect(api.getMoments).not.toHaveBeenCalled();
    expect(api.loadMomentConfigs).not.toHaveBeenCalled();
    expect(platform.status).not.toHaveBeenCalled();
    expect(platform.tools).not.toHaveBeenCalled();
    expect(api.publishMoment).not.toHaveBeenCalled();
  });
});

describe("动态设置与资料", () => {
  it.each([
    ["daily_limit", "今天已达到 1 条动态的上限"],
    ["quiet_hours", "现在是免打扰时段（23:00–08:00）"],
    ["disabled", "自动动态已暂停"],
    ["busy", "正在创作动态"],
    ["cooldown", "请约一分钟后再试"],
    ["daily_attempt_limit", "创作尝试已达到上限"],
  ])("未发布时明确说明 %s 原因", async (lastOutcome, message) => {
    api.publishMoment.mockResolvedValue({
      config: { ...config(), lastOutcome },
      post: null,
    });
    const view = render(MomentSettings, { props: { persona: persona() } });
    await flushPromises();
    await view.get(".moment-settings-toggle").trigger("click");
    await flushPromises();
    await view
      .findAll("button")
      .find((button) => button.text() === "发布一条动态")!
      .trigger("click");
    await flushPromises();
    expect(view.get(".moment-settings-success").text()).toContain(message);
  });

  it("设置草稿未保存时禁用发布，保存成功后才恢复", async () => {
    const view = render(MomentSettings, { props: { persona: persona() } });
    await flushPromises();
    await view.get(".moment-settings-toggle").trigger("click");
    await flushPromises();
    await view.get('[aria-label="自动发布动态"]').setValue(false);
    const publish = view
      .findAll("button")
      .find((button) => button.text() === "发布一条动态")!;
    expect(publish.attributes("disabled")).toBeDefined();
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(api.saveMomentConfig).toHaveBeenCalledWith(
      "persona-a",
      expect.objectContaining({ enabled: false }),
    );
    expect(publish.attributes("disabled")).toBeUndefined();
  });

  it("仅列出已启用、已授权、明确只读的配图工具", async () => {
    platform.servers.mockResolvedValue([
      { id: "allowed", enabled: true },
      { id: "disabled", enabled: false },
      { id: "other", enabled: true },
    ]);
    platform.tools.mockResolvedValue([
      {
        serverId: "allowed",
        serverName: "已授权",
        name: "images",
        description: "",
        inputSchema: {},
        annotations: { readOnlyHint: true },
      },
      {
        serverId: "allowed",
        serverName: "危险工具",
        name: "write",
        description: "",
        inputSchema: {},
        annotations: { readOnlyHint: true, destructiveHint: true },
      },
      {
        serverId: "other",
        serverName: "未授权",
        name: "images",
        description: "",
        inputSchema: {},
        annotations: { readOnlyHint: true },
      },
      {
        serverId: "disabled",
        serverName: "已关闭",
        name: "images",
        description: "",
        inputSchema: {},
        annotations: { readOnlyHint: true },
      },
    ]);
    const view = render(MomentSettings, { props: { persona: persona() } });
    await flushPromises();
    await view.get(".moment-settings-toggle").trigger("click");
    await flushPromises();
    const toolsSelect = view
      .findAllComponents({ name: "AppSelect" })
      .find((component) => component.props("label") === "选择动态配图工具")!;
    expect(toolsSelect.props("options")).toEqual([
      { value: "", label: "暂不配置配图工具" },
      { value: "allowed:images", label: "已授权 · images" },
    ]);
    expect(view.findAll('input[type="checkbox"]')).toHaveLength(1);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(api.saveMomentConfig).toHaveBeenCalledWith(
      "persona-a",
      expect.objectContaining({
        version: 1,
        dailyLimit: 1,
        quietStart: "23:00",
        quietEnd: "08:00",
        mediaServerId: null,
      }),
    );
  });

  it("基础参数可明确采用动态关键词，并保留其他JSON字段", async () => {
    const view = render(MomentMediaArguments, {
      props: {
        modelValue: '{"limit":2}',
        schema: {
          type: "object",
          required: ["query"],
          properties: { query: { type: "string", title: "搜索词" } },
        },
      },
    });
    await view.get(".moment-tool-field > button").trigger("click");
    expect(
      JSON.parse(String(view.emitted("update:modelValue")?.[0]?.[0])),
    ).toEqual({ limit: 2, query: "{{query}}" });
  });

  it("个人资料原地保存昵称签名并保留封面", async () => {
    const view = render(ProfileEditor);
    await flushPromises();
    await view.get('[aria-label="我的昵称"]').setValue(" 新昵称 ");
    await view.get('[aria-label="我的个性签名"]').setValue(" 新签名 ");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(workspace.setSettings).toHaveBeenCalledWith({
      userName: "新昵称",
      userSignature: "新签名",
      userAvatar: "我",
      userCover: "",
    });
    expect(view.emitted("close")).toHaveLength(1);
  });

  it("AI主页发消息复用现有创建会话接口并跳转", async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/moments", component: { template: "<div />" } },
        { path: "/settings/personas", component: { template: "<div />" } },
        { path: "/personas/:id", component: PersonaProfileView },
        { path: "/chats/:id", component: { template: "<div />" } },
      ],
    });
    await router.push("/personas/persona-a");
    const view = render(PersonaProfileView, {
      global: {
        plugins: [router],
        stubs: { MomentFeed: true, MomentSettings: true },
      },
    });
    await flushPromises();
    await view.get(".moment-profile-actions .btn.primary").trigger("click");
    await flushPromises();
    expect(workspace.createChat).toHaveBeenCalledWith("persona-a");
    expect(router.currentRoute.value.path).toBe("/chats/chat-a");
  });
});
