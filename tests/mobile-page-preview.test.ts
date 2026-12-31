import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import MobilePagePreview from "../src/components/MobilePagePreview.vue";
import ChatsView from "../src/views/chat/ChatsView.vue";
import DataView from "../src/views/settings/DataView.vue";
import DshHostsView from "../src/views/remote/DshHostsView.vue";
import MomentsView from "../src/views/moments/MomentsView.vue";
import * as moments from "../src/core/moments";
import * as dshHosts from "../src/core/dsh/hosts";
import * as dshTransport from "../src/core/dsh/transport";
import { DshClient } from "../src/core/dsh/client";
import { useWorkspaceStore } from "../src/stores/workspace";
import { db } from "../src/data/db";
import type { Persona } from "../src/data/models";

const wrappers: VueWrapper[] = [];

beforeEach(() => {
  vi.restoreAllMocks();
  setActivePinia(createPinia());
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  const store = useWorkspaceStore();
  store.personas = [
    {
      id: "assistant",
      name: "研究员",
      avatar: "研",
      description: "",
      systemPrompt: "提供可验证的资料",
      connectionId: "connection",
      model: "test-model",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: true,
      createdAt: 1,
      updatedAt: 1,
    } satisfies Persona,
  ];
  store.conversations = [
    {
      id: "private",
      kind: "private",
      title: "历史会话示例",
      personaId: "assistant",
      createdAt: 1,
      lastMessageAt: 1,
    },
  ];
});

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function routerAt(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      ["/chats", "聊天"],
      ["/chats/:id", "对话"],
      ["/spaces", "群聊"],
      ["/spaces/:id/edit", "编辑群聊"],
      ["/settings/computer", "主机"],
      ["/settings/data", "数据与偏好"],
      ["/settings/connections", "连接管理"],
      ["/settings/personas", "AI 伙伴"],
      ["/settings/agent-tools", "工具与 MCP"],
      ["/moments", "动态"],
      ["/profile", "我的"],
      ["/tasks", "定时任务"],
    ].map(([path, title]) => ({
      path: path!,
      meta: { title, ownHeader: ["/moments", "/profile"].includes(path!) },
      component: { template: "<div />" },
    })),
  });
  await router.push(path);
  await router.isReady();
  return router;
}

async function preview(path: string, activePath: string) {
  const router = await routerAt(activePath);
  const replace = vi.spyOn(router, "replace");
  const push = vi.spyOn(router, "push");
  const wrapper = mount(MobilePagePreview, {
    props: { path },
    global: {
      plugins: [router],
      stubs: {
        AppDialog: {
          props: ["title"],
          template:
            '<section role="dialog"><h2>{{ title }}</h2><slot /></section>',
        },
      },
    },
  });
  wrappers.push(wrapper);
  const view = path.startsWith("/chats")
    ? ChatsView
    : path === "/settings/computer"
      ? DshHostsView
      : path === "/moments"
        ? MomentsView
        : DataView;
  await vi.waitFor(() =>
    expect(wrapper.findComponent(view).exists()).toBe(true),
  );
  await flushPromises();
  return { router, replace, push, wrapper };
}

describe("手机页面滑动预览", () => {
  it.each(["/moments"])(
    "%s 预览不请求动态、统计或配置，也不重复顶栏",
    async (path) => {
      const feed = vi.spyOn(moments, "getMoments");
      const stats = vi.spyOn(moments, "getMomentStats");
      const configs = vi.spyOn(moments, "loadMomentConfigs");
      const { wrapper, router } = await preview(path, "/chats");
      expect(wrapper.find(".topbar").exists()).toBe(false);
      expect(feed).not.toHaveBeenCalled();
      expect(stats).not.toHaveBeenCalled();
      expect(configs).not.toHaveBeenCalled();
      expect(router.currentRoute.value.path).toBe("/chats");
    },
  );
  it("联系人预览使用目标 query，既不显示当前消息面板也不消费当前 new 参数", async () => {
    const { router, replace, push, wrapper } = await preview(
      "/chats?panel=contacts",
      "/chats?new=1",
    );
    expect(wrapper.find('[aria-label="AI 联系人"]').exists()).toBe(true);
    expect(wrapper.get('[aria-label="与研究员聊天"]').text()).toContain(
      "研究员",
    );
    expect(wrapper.find('[aria-label="会话列表"]').exists()).toBe(false);
    expect(wrapper.find(".recent-row").exists()).toBe(false);
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    expect(router.currentRoute.value.fullPath).toBe("/chats?new=1");
    expect(replace).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("消息预览使用自己的面板状态，不继承当前联系人页及新建命令", async () => {
    const { router, replace, push, wrapper } = await preview(
      "/chats",
      "/chats?panel=contacts&new=1",
    );
    expect(wrapper.find('[aria-label="会话列表"]').exists()).toBe(true);
    expect(wrapper.get(".recent-row strong").text()).toBe("历史会话示例");
    expect(wrapper.find('[aria-label="AI 联系人"]').exists()).toBe(false);
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    expect(router.currentRoute.value.query).toEqual({
      panel: "contacts",
      new: "1",
    });
    expect(replace).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("当前路由变化不会让挂载中的预览切面板或消费新的新建命令", async () => {
    const { router, replace, wrapper } = await preview(
      "/chats?panel=contacts",
      "/spaces",
    );
    await router.push("/chats?new=1");
    await flushPromises();
    expect(wrapper.find('[aria-label="AI 联系人"]').exists()).toBe(true);
    expect(wrapper.find('[aria-label="会话列表"]').exists()).toBe(false);
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    expect(router.currentRoute.value.query.new).toBe("1");
    expect(replace).not.toHaveBeenCalled();
  });

  it("数据页预览与首页不读取历史，进入备份子页只加载数量", async () => {
    const count = vi.spyOn(db.messages, "count").mockResolvedValue(0);
    const allMessages = vi.fn().mockResolvedValue([]);
    const filter = vi.spyOn(db.messages, "filter").mockReturnValue({
      toArray: allMessages,
    } as unknown as ReturnType<typeof db.messages.filter>);
    const { wrapper, router } = await preview(
      "/settings/data?section=backup",
      "/spaces",
    );
    expect(wrapper.findComponent(DataView).exists()).toBe(true);
    expect(wrapper.find(".topbar").exists()).toBe(false);
    expect(count).not.toHaveBeenCalled();
    expect(filter).not.toHaveBeenCalled();
    expect(allMessages).not.toHaveBeenCalled();

    wrapper.unmount();
    wrappers.splice(wrappers.indexOf(wrapper), 1);
    await router.push("/settings/data");
    const actual = mount(DataView, { global: { plugins: [router] } });
    wrappers.push(actual);
    await flushPromises();
    expect(count).not.toHaveBeenCalled();
    await router.push("/settings/data?section=backup");
    await flushPromises();
    expect(count).toHaveBeenCalledOnce();
    expect(filter).not.toHaveBeenCalled();
    expect(allMessages).not.toHaveBeenCalled();
  });

  it("主机预览显示本机主机记录，正式进入后才读取凭据和建立连接", async () => {
    const host = {
      id: "preview-host",
      name: "工作电脑",
      baseUrl: "https://computer.example",
      createdAt: 1,
    };
    vi.spyOn(dshTransport, "supportsDshNative").mockReturnValue(true);
    vi.spyOn(dshTransport, "dshTransport").mockReturnValue(
      {} as dshTransport.DshTransport,
    );
    vi.spyOn(dshHosts, "requireDshAccount").mockReturnValue("preview-owner");
    vi.spyOn(dshHosts, "listDshHosts").mockResolvedValue([host]);
    vi.spyOn(dshHosts, "selectedDshHost").mockResolvedValue(host.id);
    vi.spyOn(dshHosts, "selectDshHost").mockResolvedValue(undefined);
    const cookie = vi
      .spyOn(dshHosts, "dshHostCookie")
      .mockResolvedValue("dsh-auth-test=fixture");
    const connect = vi
      .spyOn(DshClient.prototype, "connect")
      .mockResolvedValue(undefined);
    vi.spyOn(DshClient.prototype, "listSessions").mockResolvedValue([]);
    const { wrapper, router } = await preview(
      "/settings/computer",
      "/chats?panel=contacts",
    );
    expect(wrapper.findComponent(DshHostsView).exists()).toBe(true);
    expect(wrapper.text()).toContain(host.name);
    expect(wrapper.find(".topbar").exists()).toBe(false);
    expect(cookie).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
    expect(router.currentRoute.value.fullPath).toBe("/chats?panel=contacts");
    wrapper.unmount();
    wrappers.splice(wrappers.indexOf(wrapper), 1);
    await router.push("/settings/computer");
    const actual = mount(DshHostsView, { global: { plugins: [router] } });
    wrappers.push(actual);
    await flushPromises();
    expect(cookie).toHaveBeenCalledExactlyOnceWith(host);
    expect(connect).toHaveBeenCalledOnce();
  });
});
