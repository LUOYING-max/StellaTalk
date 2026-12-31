import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import SpaceEditView from "../src/views/spaces/SpaceEditView.vue";
import ChatBackgroundCropper from "../src/components/ChatBackgroundCropper.vue";
import { useWorkspaceStore } from "../src/stores/workspace";
import { repository } from "../src/data/repositories";

const background =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ5kAAAAASUVORK5CYII=";
let wrapper: VueWrapper | undefined;
beforeEach(() => {
  setActivePinia(createPinia());
  const store = useWorkspaceStore();
  store.ready = true;
  store.personas = [
    {
      id: "member",
      name: "群成员",
      avatar: "成",
      description: "",
      systemPrompt: "讨论",
      connectionId: "connection",
      model: "test",
      temperature: 0.7,
      maxOutputTokens: 1000,
      memoryEnabled: true,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  vi.spyOn(repository, "saveSpace").mockImplementation(
    async (space, members) => {
      store.spaces = [space];
      store.members = members;
    },
  );
  vi.spyOn(store, "refresh").mockResolvedValue(undefined);
  vi.spyOn(repository, "setConversationBackground").mockResolvedValue(
    undefined,
  );
  vi.spyOn(store, "createGroupChat").mockResolvedValue({
    id: "group-conversation",
    kind: "group",
    title: "新群",
    spaceId: "space",
    createdAt: 1,
    lastMessageAt: 1,
  });
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});
async function opened(path = "/spaces/new/edit") {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/spaces", component: { template: "<div />" } },
      { path: "/spaces/:id/edit", component: SpaceEditView },
    ],
  });
  await router.push(path);
  wrapper = mount(SpaceEditView, { global: { plugins: [router] } });
  await flushPromises();
  return { view: wrapper, router };
}
describe("聊天背景入口限制", () => {
  it("新建群聊页不提供背景入口，保存只创建群聊资料", async () => {
    const { view, router } = await opened();
    await view.get("#space-name").setValue("背景群聊");
    await view.get(".persona-choice").trigger("click");
    expect(view.find(".space-chat-background").exists()).toBe(false);
    expect(view.findComponent(ChatBackgroundCropper).exists()).toBe(false);
    expect(view.text()).not.toContain("聊天背景");
    expect(useWorkspaceStore().createGroupChat).not.toHaveBeenCalled();
    await view.get("form.space-editor").trigger("submit");
    await flushPromises();
    expect(repository.saveSpace).toHaveBeenCalledOnce();
    expect(useWorkspaceStore().createGroupChat).not.toHaveBeenCalled();
    expect(repository.setConversationBackground).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe("/spaces");
  });
  it("管理既有群聊没有背景入口，保存资料不会清空会话背景", async () => {
    const store = useWorkspaceStore();
    store.spaces = [
      {
        id: "space",
        name: "既有群",
        description: "",
        icon: "群",
        color: "",
        groupPrompt: "",
        turnPolicy: "round_robin",
        maxRounds: 1,
        maxCalls: 2,
        maxOutputTokens: 1000,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    store.members = [
      {
        spaceId: "space",
        personaId: "member",
        sortOrder: 0,
        isModerator: false,
      },
    ];
    store.conversations = [
      {
        id: "chat",
        kind: "group",
        title: "既有群",
        spaceId: "space",
        chatBackground: background,
        createdAt: 1,
        lastMessageAt: 1,
      },
    ];
    const { view } = await opened("/spaces/space/edit");
    expect(view.find(".space-chat-background").exists()).toBe(false);
    expect(view.findComponent(ChatBackgroundCropper).exists()).toBe(false);
    expect(view.text()).not.toContain("聊天背景");
    await view.get("#space-name").setValue("修改群聊名称");
    await view.get("form.space-editor").trigger("submit");
    await flushPromises();
    expect(repository.saveSpace).toHaveBeenCalledOnce();
    expect(store.createGroupChat).not.toHaveBeenCalled();
    expect(repository.setConversationBackground).not.toHaveBeenCalled();
    expect(store.conversations[0]!.chatBackground).toBe(background);
  });
});
