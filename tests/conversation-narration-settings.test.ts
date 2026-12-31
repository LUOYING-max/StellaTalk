import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import { db } from "../src/data/db";
import * as database from "../src/data/db";
import { repository } from "../src/data/repositories";
import { useWorkspaceStore } from "../src/stores/workspace";
import ConversationInfoView from "../src/views/chat/ConversationInfoView.vue";
import { seedTestPersonas } from "./fixtures/personas";

vi.mock("element-plus", () => ({ ElMessageBox: { confirm: vi.fn() } }));

let wrapper: VueWrapper | undefined;
beforeEach(async () => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  setActivePinia(createPinia());
  await db.delete();
  await db.open();
  await seedTestPersonas();
  await db.conversations.put({
    id: "narration-chat",
    kind: "private",
    personaId: "persona-stella",
    title: "当前伙伴",
    createdAt: 1,
    lastMessageAt: 2,
  });
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
  document.body.replaceChildren();
});
afterAll(async () => db.delete());

async function show(preview = false) {
  const store = useWorkspaceStore();
  await store.refresh();
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/chats/:id/info", component: ConversationInfoView },
      { path: "/:pathMatch(.*)*", component: { template: "<div />" } },
    ],
  });
  await router.push("/chats/narration-chat/info");
  await router.isReady();
  wrapper = mount(ConversationInfoView, {
    attachTo: document.body,
    global: {
      plugins: [router],
      stubs: {
        PersonaMediaLibrary: true,
      },
      provide: { "stellatalk:swipe-preview": preview },
    },
  });
  await flushPromises();
  return { view: wrapper, store };
}

describe("聊天信息旁白设置", () => {
  it("默认关闭的独立旁白卡片位于生成对话总结之前", async () => {
    const { view } = await show();
    const card = view.get('[aria-label="旁白设置"]');
    const toggle = card.get('[role="switch"][aria-label="旁白描写"]');
    expect(toggle.attributes("aria-checked")).toBe("false");
    expect(card.text()).not.toContain("后续回复生效");
    const summary = view
      .findAll("button")
      .find((button) => button.text() === "生成对话总结")!;
    expect(
      card.element.compareDocumentPosition(summary.element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("开启关闭立即保存并在重新打开后保持，只改变当前伙伴的旁白偏好", async () => {
    const before = (await db.personas.get("persona-stella"))!;
    const other = await db.personas.get("persona-researcher");
    const conversation = await db.conversations.get("narration-chat");
    let { view } = await show();
    await view.get('[aria-label="旁白描写"]').trigger("click");
    await flushPromises();
    const saved = (await db.personas.get("persona-stella"))!;
    expect(saved.narrationEnabled).toBe(true);
    for (const [key, value] of Object.entries(before)) {
      if (key !== "updatedAt" && key !== "narrationEnabled")
        expect(saved[key as keyof typeof saved]).toEqual(value);
    }
    expect(view.get('[aria-label="旁白描写"]').attributes("aria-checked")).toBe(
      "true",
    );
    view.unmount();
    wrapper = undefined;
    db.close();
    await db.open();
    ({ view } = await show());
    expect(view.get('[aria-label="旁白描写"]').attributes("aria-checked")).toBe(
      "true",
    );
    await view.get('[aria-label="旁白描写"]').trigger("click");
    await flushPromises();
    expect((await db.personas.get("persona-stella"))?.narrationEnabled).toBe(
      false,
    );
    expect(await db.personas.get("persona-researcher")).toEqual(other);
    expect(await db.conversations.get("narration-chat")).toEqual(conversation);
  });

  it("失败保持原状态并允许重试，预览页禁用操作", async () => {
    const save = vi
      .spyOn(repository, "setPersonaNarrationEnabled")
      .mockRejectedValueOnce(new Error("保存失败"));
    const { view, store } = await show();
    const notify = vi.spyOn(store, "notify");
    await view.get('[aria-label="旁白描写"]').trigger("click");
    await flushPromises();
    expect(notify).toHaveBeenCalledWith("保存失败", "error");
    expect(view.get('[aria-label="旁白描写"]').attributes("aria-checked")).toBe(
      "false",
    );
    expect(
      view.get('[aria-label="旁白描写"]').attributes("disabled"),
    ).toBeUndefined();
    save.mockRestore();
    view.unmount();
    wrapper = undefined;
    const preview = await show(true);
    expect(
      preview.view.get('[aria-label="旁白描写"]').attributes("disabled"),
    ).toBeDefined();
  });

  it("群聊不显示单个伙伴旁白卡片", async () => {
    await db.conversations.update("narration-chat", {
      kind: "group",
      personaId: undefined,
    });
    const { view } = await show();
    expect(view.find('[aria-label="旁白设置"]').exists()).toBe(false);
  });

  it("直接更新读取事务内最新伙伴内容并拒绝无效状态和不存在的伙伴", async () => {
    await db.personas.update("persona-stella", { memory: "刚刚编辑的新记忆" });
    await repository.setPersonaNarrationEnabled("persona-stella", true);
    expect((await db.personas.get("persona-stella"))?.memory).toBe(
      "刚刚编辑的新记忆",
    );
    await expect(
      repository.setPersonaNarrationEnabled("missing", true),
    ).rejects.toThrow("已不存在");
    await expect(
      repository.setPersonaNarrationEnabled(
        "persona-stella",
        "true" as unknown as boolean,
      ),
    ).rejects.toThrow("状态无效");
  });

  it("事务读取期间切账号时回滚，不写入旧账号也不创建新伙伴", async () => {
    const active = vi
      .spyOn(database, "activeAccountId")
      .mockReturnValue("first-account");
    const original = db.personas.get.bind(db.personas);
    vi.spyOn(db.personas, "get").mockImplementationOnce((id) =>
      original(id).then((value) => {
        active.mockReturnValue("next-account");
        return value;
      }),
    );
    await expect(
      repository.setPersonaNarrationEnabled("persona-stella", true),
    ).rejects.toThrow("账号已切换");
    expect(
      (await original("persona-stella"))?.narrationEnabled,
    ).toBeUndefined();
  });
});
