import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter, type Router } from "vue-router";
import PersonasView from "../src/views/personas/PersonasView.vue";
import ConversationInfoView from "../src/views/chat/ConversationInfoView.vue";
import PersonaProfileView from "../src/views/moments/PersonaProfileView.vue";
import SpaceEditView from "../src/views/spaces/SpaceEditView.vue";
import { personaEditorReturnPath, spaceEditorReturnPath } from "../src/core/platform/editor-return";
import { navigateBack } from "../src/core/platform/navigation";
import { db } from "../src/data/db";
import { useWorkspaceStore } from "../src/stores/workspace";
import { seedTestPersonas } from "./fixtures/personas";
import { forgetPersonaEditorDraft } from "../src/views/personas/personaEditorDraft";

vi.mock("../src/core/agent/mcp", () => ({
  listMcpServers: vi.fn(async () => []),
}));

let wrapper: VueWrapper | undefined;
let router: Router;

beforeEach(async () => {
  forgetPersonaEditorDraft();
  await db.delete();
  await db.open();
  await seedTestPersonas();
  await db.conversations.put({
    id: "chat-stella",
    kind: "private",
    title: "Stella",
    personaId: "persona-stella",
    createdAt: 1,
    lastMessageAt: 1,
  });
  setActivePinia(createPinia());
  await useWorkspaceStore().init();
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/settings/personas", component: PersonasView },
      { path: "/personas/:id", component: PersonaProfileView },
      { path: "/spaces/:id/edit", component: SpaceEditView },
      { path: "/chats/:id/info", component: ConversationInfoView },
      { path: "/chats/:id", component: { template: "<p>聊天</p>" } },
      { path: "/settings/agent-tools", component: { template: "<p>MCP</p>" } },
      { path: "/:pathMatch(.*)*", component: { template: "<p>其他页面</p>" } },
    ],
  });
});

afterEach(() => {
  wrapper?.unmount();
  router.options.history.destroy();
  forgetPersonaEditorDraft();
  vi.restoreAllMocks();
});

async function open(path = "/chats/chat-stella/info") {
  await router.push(path);
  await router.isReady();
  wrapper = mount(
    { template: "<RouterView />" },
    { attachTo: document.body, global: { plugins: [router], stubs: { Teleport: true, MomentFeed: true, MomentSettings: true, PersonaMediaLibrary: true } } },
  );
  await flushPromises();
  return wrapper;
}

async function editFromInfo() {
  const view = await open();
  await view.get('a[href^="/settings/personas?edit="]').trigger("click");
  await flushPromises();
  expect(view.find("#persona-form").exists()).toBe(true);
  return view;
}

async function expectInfo() {
  await vi.waitFor(() =>
    expect(router.currentRoute.value.path).toBe("/chats/chat-stella/info"),
  );
  await flushPromises();
  expect(wrapper!.get("h1").text()).toBe("聊天信息");
  expect(wrapper!.find("#persona-form").exists()).toBe(false);
}

describe("从聊天信息打开伙伴编辑器的返回位置", () => {
  it.each(["关闭", "取消", "Escape", "遮罩"])(
    "%s 后直接返回原聊天信息，不需要再按返回键",
    async (action) => {
      const view = await editFromInfo();
      await view.get("#persona-name").setValue("未保存的名字");
      if (action === "关闭")
        await view.get('[aria-label="关闭弹窗"]').trigger("click");
      else if (action === "取消")
        await view
          .findAll("button")
          .find((button) => button.text() === "取消")!
          .trigger("click");
      else if (action === "遮罩")
        await view.get(".dialog-backdrop").trigger("click");
      else
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      await expectInfo();
      expect((await db.personas.get("persona-stella"))?.name).toBe("Stella");
    },
  );

  it("保存后返回原聊天信息，并显示已保存的新名字", async () => {
    const view = await editFromInfo();
    await view.get("#persona-name").setValue("新的名字");
    await view.get("#persona-form").trigger("submit");
    await expectInfo();
    expect(view.get(".info-identity strong").text()).toBe("新的名字");
    expect((await db.personas.get("persona-stella"))?.name).toBe("新的名字");
  });

  it("从伙伴列表编辑时仍留在列表，不沿历史返回聊天", async () => {
    const view = await open();
    await router.push("/settings/personas");
    await flushPromises();
    await view.get('[aria-label="编辑Stella"]').trigger("click");
    await view.get('[aria-label="关闭弹窗"]').trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/settings/personas");
    expect(view.find("#persona-form").exists()).toBe(false);
  });

  it("无历史记录的编辑链接仍能返回，错误会话来源不会跳转", async () => {
    let view = await open(
      "/settings/personas?edit=persona-stella&conversation=chat-stella",
    );
    await view.get('[aria-label="关闭弹窗"]').trigger("click");
    await expectInfo();
    await router.push(
      "/settings/personas?edit=persona-researcher&conversation=chat-stella",
    );
    await flushPromises();
    view = wrapper!;
    await view.get('[aria-label="关闭弹窗"]').trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/settings/personas");
  });
});

describe("个人主页及嵌套编辑返回", () => {
  async function editFromProfile() {
    const view = await open("/personas/persona-stella");
    await view.get('[aria-label="编辑伙伴资料"]').trigger("click");
    await flushPromises();
    expect(view.find("#persona-form").exists()).toBe(true);
    return view;
  }

  async function expectProfile() {
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe("/personas/persona-stella"));
    await flushPromises();
    expect(wrapper!.find(".persona-profile-page").exists()).toBe(true);
    expect(wrapper!.find("#persona-form").exists()).toBe(false);
  }

  it.each(["关闭", "取消", "Escape", "遮罩", "系统返回", "浏览器返回"])("%s 回到原伙伴主页", async (action) => {
    const view = await editFromProfile();
    await view.get("#persona-name").setValue("未保存的名字");
    if (action === "关闭") await view.get('[aria-label="关闭弹窗"]').trigger("click");
    else if (action === "取消") await view.findAll("button").find((button) => button.text() === "取消")!.trigger("click");
    else if (action === "遮罩") await view.get(".dialog-backdrop").trigger("click");
    else if (action === "系统返回") {
      vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{ width: 1, height: 1 }] as unknown as DOMRectList);
      await navigateBack(router);
    }
    else if (action === "浏览器返回") router.back();
    else document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await expectProfile();
    expect((await db.personas.get("persona-stella"))?.name).toBe("Stella");
  });

  it("保存回到主页并显示新名字", async () => {
    const view = await editFromProfile();
    await view.get("#persona-name").setValue("新的伙伴名字");
    await view.get("#persona-form").trigger("submit");
    await expectProfile();
    expect(view.text()).toContain("新的伙伴名字");
  });

  it("从主页发消息时缺少连接的配置入口也携带来源", async () => {
    const store = useWorkspaceStore();
    store.connections = [];
    const view = await open("/personas/persona-stella");
    await view.findAll("button").find((button) => button.text() === "发消息")!.trigger("click");
    await flushPromises();
    await view.get('[aria-label="关闭弹窗"]').trigger("click");
    await expectProfile();
  });

  it("直接编辑链接关闭也回到对应主页，不依赖历史", async () => {
    const view = await open("/settings/personas?edit=persona-stella&returnTo=%2Fpersonas%2Fpersona-stella");
    await view.get('[aria-label="关闭弹窗"]').trigger("click");
    await expectProfile();
  });

  it.each(["完成", "取消", "系统返回"])("性格编辑%s先返回资料弹窗，关闭后再回原主页", async (action) => {
    const view = await editFromProfile();
    await view.get('[aria-label="编辑性格"]').trigger("click");
    await flushPromises();
    await view.get("#persona-prompt").setValue("新的性格草稿");
    if (action === "系统返回") await navigateBack(router);
    else await view.findAll(".document-heading button").find((button) => button.text() === action)!.trigger("click");
    await vi.waitFor(() => expect(router.currentRoute.value.query.editor).toBeUndefined());
    await flushPromises();
    expect(view.find("#persona-form").exists()).toBe(true);
    expect(view.get(".personality-details .persona-document-excerpt").text().includes("新的性格草稿")).toBe(action === "完成");
    await view.get('[aria-label="关闭弹窗"]').trigger("click");
    await expectProfile();
    expect((await db.personas.get("persona-stella"))?.systemPrompt).not.toBe("新的性格草稿");
  });

  it.each(["https://example.com", "//example.com", "/personas/persona-researcher", "/login", "/chats/unknown/info"])("拒绝无关的返回目标 %s", (returnTo) => {
    expect(personaEditorReturnPath("persona-stella", { returnTo }, useWorkspaceStore().conversations)).toBeUndefined();
  });
});

describe("群聊编辑返回", () => {
  async function group() {
    await db.spaces.put({ id: "team", name: "测试群聊", description: "", icon: "群", color: "#abcdef", groupPrompt: "", turnPolicy: "round_robin", maxRounds: 1, maxCalls: 6, createdAt: 1, updatedAt: 1 });
    await db.space_members.put({ spaceId: "team", personaId: "persona-stella", sortOrder: 0, isModerator: true });
    await db.conversations.put({ id: "team-chat", kind: "group", title: "测试群聊", spaceId: "team", createdAt: 1, lastMessageAt: 1 });
    await useWorkspaceStore().refresh();
  }
  it.each(["取消", "保存", "顶部返回"])("从群聊信息进入，%s回到原群聊信息", async (action) => {
    await group();
    const view = await open("/chats/team-chat/info");
    await view.get('a[href^="/spaces/team/edit"]').trigger("click");
    await flushPromises();
    await view.get("#space-name").setValue("群聊新名字");
    if (action === "保存") await view.get("form.space-editor").trigger("submit");
    else if (action === "顶部返回") await view.get("a.back-link").trigger("click");
    else await view.findAll("a").find((link) => link.text() === "取消")!.trigger("click");
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe("/chats/team-chat/info"));
    expect((await db.spaces.get("team"))?.name).toBe(action === "保存" ? "群聊新名字" : "测试群聊");
  });
  it("群聊返回位置必须对应本群，联系人和列表来源保持原行为", async () => {
    await group();
    const conversations = useWorkspaceStore().conversations;
    expect(spaceEditorReturnPath("team", { returnTo: "/chats/team-chat/info" }, conversations)).toBe("/chats/team-chat/info");
    expect(spaceEditorReturnPath("other", { returnTo: "/chats/team-chat/info" }, conversations)).toBe("/spaces");
    expect(spaceEditorReturnPath("team", { from: "contacts" }, conversations)).toBe("/chats?panel=contacts");
  });
});
