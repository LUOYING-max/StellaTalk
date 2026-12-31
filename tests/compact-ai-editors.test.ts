import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import {
  createMemoryHistory,
  createRouter,
  createWebHashHistory,
} from "vue-router";
import PersonasView from "../src/views/personas/PersonasView.vue";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { personalities } from "../src/data/personalities";
import { seedTestPersonas } from "./fixtures/personas";
import { useWorkspaceStore } from "../src/stores/workspace";
import { ElMessageBox } from "element-plus";
import { choosePersonality } from "./fixtures/personality-picker";

let wrapper: VueWrapper | undefined;
let personaRouter: ReturnType<typeof createRouter>;
beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
  await seedTestPersonas();
  setActivePinia(createPinia());
  await useWorkspaceStore().init();
});
afterEach(() => {
  wrapper?.unmount();
  personaRouter?.options.history.destroy();
  vi.restoreAllMocks();
});

async function openPersona(
  history = createMemoryHistory(),
  path = "/settings/personas",
) {
  const router = createRouter({
    history,
    routes: [
      "/settings/personas",
      "/settings/connections",
      "/settings/computer",
      "/settings/data",
      "/settings/agent-tools",
      "/tasks",
    ].map((path) => ({ path, component: { template: "<div />" } })),
  });
  personaRouter = router;
  await router.push(path);
  await router.isReady();
  wrapper = mount(PersonasView, {
    global: {
      plugins: [router],
      stubs: {
        AppDialog: {
          template: '<section><slot /><slot name="footer" /></section>',
        },
      },
    },
  });
  if (!path.includes("editor="))
    await wrapper.get('[aria-label="编辑Stella"]').trigger("click");
  await flushPromises();
  return wrapper;
}
async function editDocument(view: VueWrapper, kind: "性格" | "长期记忆") {
  await view
    .get(kind === "性格" ? "#persona-personality-tab" : "#persona-memory-tab")
    .trigger("click");
  await view.get(`[aria-label="编辑${kind}"]`).trigger("click");
  await flushPromises();
  expect(view.find("#persona-form").exists()).toBe(false);
}
async function completeDocument(view: VueWrapper) {
  await view.get(".document-heading .primary").trigger("click");
  await vi.waitFor(() =>
    expect(view.find("#persona-form").exists()).toBe(true),
  );
}

describe("伙伴编辑的必要操作", () => {
  it.each([256, 204800, 0])(
    "历史输出上限为%s时只提供模型和温度并正常保存",
    async (maxOutputTokens) => {
      await db.personas.update("persona-stella", { maxOutputTokens });
      await useWorkspaceStore().refresh();
      const view = await openPersona();
      expect(
        view
          .findAll(".persona-options input")
          .map((input) => input.attributes("id")),
      ).toEqual(["persona-model", "persona-temperature"]);
      expect(view.find("#persona-tokens").exists()).toBe(false);
      expect(view.get(".persona-options").text()).not.toContain("Token");
      await view.get("#persona-name").setValue("旧资料正常保存");
      await view.get("#persona-temperature").setValue("0.85");
      await view.get("#persona-form").trigger("submit");
      await vi.waitFor(async () =>
        expect(await db.personas.get("persona-stella")).toMatchObject({
          name: "旧资料正常保存",
          temperature: 0.85,
        }),
      );
    },
  );

  it("编辑旧伙伴后新建伙伴不继承历史输出上限", async () => {
    await db.personas.update("persona-stella", { maxOutputTokens: 256 });
    await useWorkspaceStore().refresh();
    const view = await openPersona();
    await view
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    await view
      .findAll("button")
      .find((button) => button.text() === "创建伙伴")!
      .trigger("click");
    expect(view.find("#persona-tokens").exists()).toBe(false);
    await view.get("#persona-name").setValue("新建伙伴");
    await view.get("#persona-form").trigger("submit");
    await vi.waitFor(async () =>
      expect(
        (await db.personas.toArray()).find(
          (persona) => persona.name === "新建伙伴",
        ),
      ).toBeDefined(),
    );
    expect(
      (await db.personas.toArray()).find(
        (persona) => persona.name === "新建伙伴",
      ),
    ).not.toHaveProperty("maxOutputTokens");
  });

  it("应用内服务选择保留空值和全部连接，切换时填默认模型并保存对应连接", async () => {
    for (const [id, displayName, defaultModel, enabled] of [
      ["service-a", "DS", "model-a", true],
      ["service-b", "第二服务", "model-b", false],
    ] as const)
      await repository.saveConnection({
        id,
        displayName,
        defaultModel,
        enabled,
        providerType: "openai",
        baseUrl: "https://example.test/v1",
        apiKeyRef: `${id}-key`,
        requestTimeoutMs: 30000,
        maxRetries: 0,
        createdAt: 1,
        updatedAt: 1,
      });
    await useWorkspaceStore().refresh();
    const view = await openPersona();
    const trigger = view.get('[role="combobox"][aria-label="AI 服务"]');
    await trigger.trigger("click");
    expect(
      view.findAll('[role="option"]').map((option) => option.text()),
    ).toEqual(["稍后选择", "DS", "第二服务（已停用）"]);
    await view.get('[role="option"][aria-label="DS"]').trigger("click");
    expect(view.get<HTMLInputElement>("#persona-model").element.value).toBe(
      "model-a",
    );
    await trigger.trigger("keydown", { key: "ArrowDown" });
    await trigger.trigger("keydown", { key: "End" });
    await trigger.trigger("keydown", { key: "Enter" });
    expect(view.get<HTMLInputElement>("#persona-model").element.value).toBe(
      "model-b",
    );
    await trigger.trigger("click");
    await view.get('[role="option"][aria-label="稍后选择"]').trigger("click");
    expect(view.get<HTMLInputElement>("#persona-model").element.value).toBe("");
    expect(view.get("#persona-model").attributes("disabled")).toBeDefined();
    await trigger.trigger("click");
    await view.get('[role="option"][aria-label="DS"]').trigger("click");
    await view.get("#persona-form").trigger("submit");
    await vi.waitFor(async () =>
      expect(await db.personas.get("persona-stella")).toMatchObject({
        connectionId: "service-a",
        model: "model-a",
      }),
    );
  });

  it("性格卡片打开独立编辑页，选择预设和完成保留父表单身份草稿", async () => {
    const view = await openPersona();
    expect(
      view.get<HTMLDetailsElement>(".agent-capabilities").element.open,
    ).toBe(false);
    const originalAvatar = view.get(".persona-identity .user-avatar").text();
    await view.get("#persona-name").setValue("小星");
    await editDocument(view, "性格");
    expect(personaRouter.currentRoute.value.query.editor).toBe("personality");
    await choosePersonality(view, "幽幽");
    expect(view.get<HTMLTextAreaElement>("#persona-prompt").element.value).toBe(
      personalities[0]!.systemPrompt,
    );
    await view.get("#persona-prompt").setValue("自然温柔地聊天");
    await completeDocument(view);
    expect(view.get<HTMLInputElement>("#persona-name").element.value).toBe(
      "小星",
    );
    expect(view.get(".persona-identity .user-avatar").text()).toBe(
      originalAvatar,
    );
    expect(view.get(".personality-details").text()).toContain("自然温柔地聊天");
    await view.get("#persona-form").trigger("submit");
    await vi.waitFor(async () =>
      expect((await db.personas.get("persona-stella"))?.systemPrompt).toBe(
        "自然温柔地聊天",
      ),
    );
  });

  it("空白性格需确认，取消保留草稿，确认只清除性格并可保存", async () => {
    const view = await openPersona();
    await editDocument(view, "长期记忆");
    await view.get("#persona-long-memory").setValue("保留长期记忆");
    await completeDocument(view);
    const name = view.get<HTMLInputElement>("#persona-name").element.value;
    const avatar = view.get(".persona-identity .user-avatar").text();
    await editDocument(view, "性格");
    const prompt =
      view.get<HTMLTextAreaElement>("#persona-prompt").element.value;
    const confirm = vi
      .spyOn(ElMessageBox, "confirm")
      .mockRejectedValueOnce("cancel");
    await choosePersonality(view, "空白");
    await flushPromises();
    expect(view.get<HTMLTextAreaElement>("#persona-prompt").element.value).toBe(
      prompt,
    );
    // Element Plus overloads confirm with incompatible promise result types.
    confirm.mockResolvedValueOnce("confirm" as never);
    await choosePersonality(view, "空白");
    await flushPromises();
    expect(view.get<HTMLTextAreaElement>("#persona-prompt").element.value).toBe(
      "",
    );
    expect(view.get('[aria-label="选择基础性格"]').text()).toContain("空白");
    await completeDocument(view);
    expect(view.get<HTMLInputElement>("#persona-name").element.value).toBe(
      name,
    );
    expect(view.get(".persona-identity .user-avatar").text()).toBe(avatar);
    expect(view.get(".memory-details").text()).toContain("保留长期记忆");
    await view.get("#persona-form").trigger("submit");
    await vi.waitFor(async () =>
      expect(await db.personas.get("persona-stella")).toMatchObject({
        name,
        systemPrompt: "",
        memory: "保留长期记忆",
      }),
    );
  });

  it("取消和浏览器返回丢弃文本编辑，完成只更新父草稿，空白提示不会成为实际性格", async () => {
    const view = await openPersona();
    const original = (await db.personas.get("persona-stella"))!;
    await view.get("#persona-name").setValue("父表单草稿");
    await editDocument(view, "性格");
    await view.get("#persona-prompt").setValue("取消的性格");
    await view.get(".document-heading .btn:not(.primary)").trigger("click");
    await vi.waitFor(() =>
      expect(view.find("#persona-form").exists()).toBe(true),
    );
    expect(view.get(".personality-details").text()).not.toContain("取消的性格");
    expect(view.get<HTMLInputElement>("#persona-name").element.value).toBe(
      "父表单草稿",
    );
    await editDocument(view, "长期记忆");
    await view.get("#persona-long-memory").setValue("返回时丢弃");
    personaRouter.back();
    await vi.waitFor(() =>
      expect(view.find("#persona-form").exists()).toBe(true),
    );
    expect(view.get(".memory-details").text()).not.toContain("返回时丢弃");
    await editDocument(view, "性格");
    await view.get("#persona-prompt").setValue("");
    expect(view.get("#persona-prompt").attributes("placeholder")).toContain(
      "核心身份",
    );
    await completeDocument(view);
    await editDocument(view, "性格");
    expect(view.get<HTMLTextAreaElement>("#persona-prompt").element.value).toBe(
      "",
    );
    expect(await db.personas.get(original.id)).toEqual(original);
  });

  it("移除记住当前对话开关，保存旧关闭记录时默认启用", async () => {
    await db.personas.update("persona-stella", { memoryEnabled: false });
    await useWorkspaceStore().refresh();
    const view = await openPersona();
    expect(view.find("#persona-memory").exists()).toBe(false);
    expect(view.text()).not.toContain("记住当前对话");
    await view.get("#persona-form").trigger("submit");
    await vi.waitFor(async () =>
      expect((await db.personas.get("persona-stella"))?.memoryEnabled).toBe(
        true,
      ),
    );
  });

  it("原生 hash 路由返回时恢复伙伴草稿，并丢弃当前编辑页内容", async () => {
    const view = await openPersona(createWebHashHistory());
    await view.get("#persona-name").setValue("原生草稿");
    await editDocument(view, "性格");
    expect(window.location.hash).toContain("editor=personality");
    await view.get("#persona-prompt").setValue("不应保留的编辑");
    personaRouter.back();
    await vi.waitFor(() =>
      expect(view.find("#persona-form").exists()).toBe(true),
    );
    expect(view.get<HTMLInputElement>("#persona-name").element.value).toBe(
      "原生草稿",
    );
    expect(view.get(".personality-details").text()).not.toContain(
      "不应保留的编辑",
    );
  });

  it("直接进入已有伙伴的编辑链接可返回；无效链接退回列表", async () => {
    const view = await openPersona(
      createMemoryHistory(),
      "/settings/personas?editor=personality&draft=persona-stella",
    );
    expect(view.get<HTMLTextAreaElement>("#persona-prompt").element.value).toBe(
      (await db.personas.get("persona-stella"))!.systemPrompt,
    );
    await completeDocument(view);
    expect(personaRouter.currentRoute.value.fullPath).toBe(
      "/settings/personas",
    );
    await view
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    await personaRouter.push(
      "/settings/personas?editor=memory&draft=missing-partner",
    );
    await flushPromises();
    expect(personaRouter.currentRoute.value.fullPath).toBe(
      "/settings/personas",
    );
    expect(view.find(".persona-document-page").exists()).toBe(false);
    expect(view.find("#persona-form").exists()).toBe(false);
  });

  it("前进到旧伙伴编辑链接不会串改当前伙伴草稿，重复完成只返回一次", async () => {
    const view = await openPersona(createWebHashHistory());
    await editDocument(view, "性格");
    await view.get(".document-heading .btn:not(.primary)").trigger("click");
    await vi.waitFor(() =>
      expect(view.find("#persona-form").exists()).toBe(true),
    );
    await view
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    await view.get('[aria-label="编辑知更"]').trigger("click");
    await view.get("#persona-name").setValue("知更未保存草稿");
    let staleEntryVisited = false;
    const stop = personaRouter.afterEach((to) => {
      if (to.query.editor === "personality") staleEntryVisited = true;
    });
    personaRouter.forward();
    await vi.waitFor(() => {
      expect(staleEntryVisited).toBe(true);
      expect(personaRouter.currentRoute.value.query.editor).toBeUndefined();
    });
    stop();
    expect(view.get<HTMLInputElement>("#persona-name").element.value).toBe(
      "知更未保存草稿",
    );
    await editDocument(view, "长期记忆");
    await view.get("#persona-long-memory").setValue("只应用一次");
    const back = vi.spyOn(personaRouter, "back");
    const replace = vi.spyOn(personaRouter, "replace");
    const complete = view.get(".document-heading .primary");
    await Promise.all([complete.trigger("click"), complete.trigger("click")]);
    await vi.waitFor(() =>
      expect(view.find("#persona-form").exists()).toBe(true),
    );
    expect(back.mock.calls.length + replace.mock.calls.length).toBe(1);
    expect(view.get(".memory-details").text()).toContain("只应用一次");
  });

  it("收起的模型参数无效时展开对应设置，仍保留新增服务入口", async () => {
    const view = await openPersona();
    const model = view.get<HTMLInputElement>("#persona-model");
    const details = model.element.closest("details")!;
    expect(details.open).toBe(false);
    await view.get("#persona-temperature").trigger("invalid");
    expect(details.open).toBe(true);
    expect(
      view.get("#persona-temperature").attributes("aria-describedby"),
    ).toBe("persona-temperature-help");
    expect(view.get("#persona-temperature-help").text()).toBe(
      "较低时回答更稳定，较高时表达更多样。",
    );
    expect(view.get("#persona-temperature-help").isVisible()).toBe(true);
    expect(view.get(".add-service").attributes("href")).toBe(
      "/settings/connections",
    );
  });
});
