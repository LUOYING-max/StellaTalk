import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { seedTestPersonas } from "./fixtures/personas";
import { useWorkspaceStore } from "../src/stores/workspace";
import PersonasView from "../src/views/personas/PersonasView.vue";
import SpaceEditView from "../src/views/spaces/SpaceEditView.vue";
import TaskEditView from "../src/views/schedules/TaskEditView.vue";
import DataView from "../src/views/settings/DataView.vue";
import type { AiConnection } from "../src/data/models";
import * as memoryDocuments from "../src/core/memory/document";
import * as taskNotifications from "../src/core/platform/notifications";

vi.mock("../src/core/scheduler", () => ({
  localDateTimeToUtc: (local: string) => new Date(`${local}Z`).getTime(),
  nextOccurrence: () => Date.now() + 3600000,
  runScheduleNow: vi.fn(),
  scanDueTasks: vi.fn(),
  schedulerRuntime: { error: "" },
}));
const routes = [
  "/settings/personas",
  "/settings/connections",
  "/settings/computer",
  "/settings/agent-tools",
  "/settings/data",
  "/spaces/:id/edit",
  "/tasks/:id/edit",
  "/spaces",
  "/tasks",
  "/chats/:id",
  "/chats",
].map((path) => ({ path, component: { template: "<div />" } }));
const connection: AiConnection = {
  id: "ui-connection",
  displayName: "测试连接",
  providerType: "openai",
  baseUrl: "https://example.com/v1",
  apiKeyRef: "ui-key",
  defaultModel: "example-model",
  enabled: true,
  requestTimeoutMs: 120000,
  maxRetries: 0,
  createdAt: 1,
  updatedAt: 1,
};

beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
  await seedTestPersonas();
  setActivePinia(createPinia());
  await useWorkspaceStore().init();
});
async function mounted(
  view:
    | typeof PersonasView
    | typeof SpaceEditView
    | typeof TaskEditView
    | typeof DataView,
  path: string,
) {
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push(path);
  await router.isReady();
  const wrapper = mount(view, {
    global: {
      plugins: [router],
      stubs: {
        AppDialog: {
          props: ["title"],
          template:
            '<section><h2>{{ title }}</h2><slot /><slot name="footer" /></section>',
        },
      },
    },
  });
  await flushPromises();
  return { wrapper, router };
}

describe("角色、空间与任务交互", () => {
  it("伙伴列表标题、计数与创建入口合并为一栏", async () => {
    const { wrapper } = await mounted(PersonasView, "/settings/personas");
    expect(wrapper.findAll(".page-heading")).toHaveLength(1);
    expect(wrapper.get("h1").text()).toContain("AI 伙伴");
    expect(wrapper.get(".page-heading .badge").text()).toBe(
      String(useWorkspaceStore().personas.length),
    );
    expect(wrapper.get(".page-heading button").text()).toBe("创建伙伴");
    expect(wrapper.text()).not.toContain("我的伙伴");
    expect(wrapper.find(".page-subtitle").exists()).toBe(false);
    wrapper.unmount();
  });
  it("本地文档追加到记忆，可修改后保存，角色模板入口已移除", async () => {
    vi.spyOn(memoryDocuments, "readMemoryDocument").mockResolvedValue({
      kind: "text",
      text: "共同经历：一起看樱花",
    });
    const prompt = (await db.personas.get("persona-stella"))!.systemPrompt;
    const { wrapper } = await mounted(PersonasView, "/settings/personas");
    expect(wrapper.find(".persona-templates").exists()).toBe(false);
    await wrapper.get('[aria-label="编辑Stella"]').trigger("click");
    await wrapper.get("#persona-memory-tab").trigger("click");
    const input = wrapper.get<HTMLInputElement>('[aria-label="本地记忆文档"]');
    Object.defineProperty(input.element, "files", {
      configurable: true,
      value: [new File(["记忆"], "memory.md")],
    });
    await input.trigger("change");
    await flushPromises();
    expect(
      wrapper.get(".personality-details .persona-document-excerpt").text(),
    ).toBe(prompt.trim());
    await wrapper.get("#persona-memory-tab").trigger("click");
    await wrapper.get('[aria-label="编辑长期记忆"]').trigger("click");
    await flushPromises();
    expect(
      wrapper.get<HTMLTextAreaElement>("#persona-long-memory").element.value,
    ).toBe("共同经历：一起看樱花");
    await wrapper.get("#persona-long-memory").setValue("修改后的长期记忆");
    await wrapper.get(".document-heading .btn.primary").trigger("click");
    await flushPromises();
    await wrapper.get("#persona-form").trigger("submit");
    await vi.waitFor(async () =>
      expect(await db.personas.get("persona-stella")).toMatchObject({
        memory: "修改后的长期记忆",
        systemPrompt: prompt,
      }),
    );
    wrapper.unmount();
  });
  it("导入角色 JSON 后取消，原角色性格与记忆保持原值", async () => {
    vi.spyOn(memoryDocuments, "readMemoryDocument").mockResolvedValue({
      kind: "persona",
      document: {
        format: "stellatalk.persona",
        version: 1,
        name: "迁移的新名字",
        description: "新介绍",
        systemPrompt: "新的性格",
        memory: "新的记忆",
      },
    });
    const original = (await db.personas.get("persona-stella"))!;
    const { wrapper } = await mounted(PersonasView, "/settings/personas");
    await wrapper.get('[aria-label="编辑Stella"]').trigger("click");
    const input = wrapper.get<HTMLInputElement>('[aria-label="本地记忆文档"]');
    Object.defineProperty(input.element, "files", {
      value: [new File(["{}"], "persona.json")],
    });
    await input.trigger("change");
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>("#persona-name").element.value).toBe(
      original.name,
    );
    await wrapper
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    expect(await db.personas.get(original.id)).toEqual(original);
    wrapper.unmount();
  });
  it.each(["personality", "memory"] as const)(
    "旧JSON导入%s只替换当前文档",
    async (target) => {
      vi.spyOn(memoryDocuments, "readMemoryDocument").mockResolvedValue({
        kind: "persona",
        document: {
          format: "stellatalk.persona",
          version: 1,
          name: "不应覆盖的名字",
          description: "不应覆盖的介绍",
          systemPrompt: "JSON中的性格正文",
          memory: "JSON中的记忆正文",
        },
      });
      const original = (await db.personas.get("persona-stella"))!;
      const { wrapper } = await mounted(PersonasView, "/settings/personas");
      await wrapper.get('[aria-label="编辑Stella"]').trigger("click");
      await wrapper.get(`#persona-${target}-tab`).trigger("click");
      const input = wrapper.get<HTMLInputElement>(
        '[aria-label="本地记忆文档"]',
      );
      Object.defineProperty(input.element, "files", {
        value: [new File(["{}"], "legacy-persona.json")],
      });
      await input.trigger("change");
      await flushPromises();
      expect(wrapper.get<HTMLInputElement>("#persona-name").element.value).toBe(
        original.name,
      );
      await wrapper.get("#persona-form").trigger("submit");
      await vi.waitFor(async () =>
        expect(await db.personas.get(original.id)).toMatchObject({
          name: original.name,
          description: original.description,
          systemPrompt:
            target === "personality"
              ? "JSON中的性格正文"
              : original.systemPrompt,
          memory:
            target === "memory" ? "JSON中的记忆正文" : original.memory || "",
        }),
      );
      wrapper.unmount();
    },
  );

  it("延迟读取在取消后失效，也不会覆盖读取期间输入的新记忆", async () => {
    let finish!: (value: memoryDocuments.MemoryImport) => void;
    vi.spyOn(memoryDocuments, "readMemoryDocument").mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { wrapper } = await mounted(PersonasView, "/settings/personas");
    await wrapper.get('[aria-label="编辑Stella"]').trigger("click");
    const choose = async () => {
      const input = wrapper.get<HTMLInputElement>(
        '[aria-label="本地记忆文档"]',
      );
      Object.defineProperty(input.element, "files", {
        configurable: true,
        value: [new File(["旧文件"], "memory.txt")],
      });
      await input.trigger("change");
    };
    await choose();
    await wrapper
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    await wrapper.get('[aria-label="编辑知更"]').trigger("click");
    finish({ kind: "text", text: "迟到的旧记忆" });
    await flushPromises();
    await wrapper.get("#persona-memory-tab").trigger("click");
    await wrapper.get('[aria-label="编辑长期记忆"]').trigger("click");
    await flushPromises();
    expect(
      wrapper.get<HTMLTextAreaElement>("#persona-long-memory").element.value,
    ).toBe("");
    await choose();
    await wrapper.get("#persona-long-memory").setValue("用户正在编辑的新记忆");
    finish({ kind: "text", text: "冲突的旧文件" });
    await flushPromises();
    expect(
      wrapper.get<HTMLTextAreaElement>("#persona-long-memory").element.value,
    ).toBe("用户正在编辑的新记忆");
    expect(wrapper.get('[role="alert"]').text()).toContain("内容已修改");
    wrapper.unmount();
  });
  it("个人资料弹窗中的昵称可编辑并保存到个人设置", async () => {
    const { wrapper } = await mounted(DataView, "/settings/data");
    await wrapper.get('[aria-label="编辑个人资料"]').trigger("click");
    await wrapper.get("#user-name").setValue("  小樱  ");
    await wrapper.get("#profile-edit-form").trigger("submit");
    await vi.waitFor(async () =>
      expect((await repository.getSettings()).userName).toBe("小樱"),
    );
    expect(useWorkspaceStore().settings.userName).toBe("小樱");
    await wrapper.get('[aria-label="编辑个人资料"]').trigger("click");
    await wrapper.get("#user-name").setValue(" ");
    await wrapper.get("#profile-edit-form").trigger("submit");
    expect((await repository.getSettings()).userName).toBe("小樱");
    wrapper.unmount();
  });
  it("设置显示五个可访问主题色卡，选择星空和樱花写入本地设置", async () => {
    const { wrapper } = await mounted(DataView, "/settings/data");
    await wrapper.get(".appearance-panel > summary").trigger("click");
    await flushPromises();
    expect(wrapper.findAll('input[name="app-theme"]')).toHaveLength(5);
    expect(
      (wrapper.get('input[aria-label="浅色"]').element as HTMLInputElement)
        .checked,
    ).toBe(true);
    for (const [name, value] of [
      ["星空", "starry"],
      ["樱花", "sakura"],
      ["跟随系统", "system"],
    ]) {
      await wrapper.get(`input[aria-label="${name}"]`).setValue();
      await flushPromises();
      await vi.waitFor(async () =>
        expect((await repository.getSettings()).theme).toBe(value),
      );
      expect(
        (wrapper.get(`input[aria-label="${name}"]`).element as HTMLInputElement)
          .checked,
      ).toBe(true);
      await wrapper.get('[aria-label="返回设置"]').trigger("click");
      await flushPromises();
      expect(wrapper.get(".appearance-panel > summary").text()).toContain(
        `${name} · 紧凑`,
      );
      await wrapper.get(".appearance-panel > summary").trigger("click");
      await flushPromises();
    }
    expect(wrapper.text()).not.toContain("YOUR SPACE");
    wrapper.unmount();
  });
  it("新伙伴保存名称、提示词、连接与模型，并通过明确配置才能聊天", async () => {
    await repository.saveConnection(connection);
    await useWorkspaceStore().refresh();
    const { wrapper } = await mounted(PersonasView, "/settings/personas");
    const createButton = wrapper
      .findAll("button")
      .find((button) => button.text().includes("创建伙伴"))!;
    await createButton.trigger("click");
    await wrapper.get("#persona-name").setValue("验收顾问");
    await wrapper.get('[aria-label="编辑性格"]').trigger("click");
    await flushPromises();
    await wrapper.get("#persona-prompt").setValue("提出可以核验的具体建议。");
    await wrapper.get(".document-heading .btn.primary").trigger("click");
    await flushPromises();
    await wrapper.get("#persona-form").trigger("submit");
    await flushPromises();
    await vi.waitFor(() => expect(wrapper.text()).toContain("验收顾问"));
    const saved = (await db.personas.toArray()).find(
      (persona) => persona.name === "验收顾问",
    );
    expect(saved?.connectionId).toBe(connection.id);
    expect(saved?.model).toBe("example-model");
    expect(saved?.systemPrompt).toBe("提出可以核验的具体建议。");
    expect(wrapper.text()).toContain("验收顾问");
    wrapper.unmount();
  });

  it.each(["/spaces/new/edit", "/spaces/new/edit?from=contacts"])(
    "空间编辑先校验成员，再保存成员顺序和主持人并返回来源 %s",
    async (path) => {
      const { wrapper, router } = await mounted(SpaceEditView, path);
      await wrapper.get("#space-name").setValue("产品评审室");
      await wrapper.get("form").trigger("submit");
      expect(wrapper.get('[role="alert"]').text()).toContain(
        "至少邀请一位角色",
      );
      const choices = wrapper.findAll(".persona-choice");
      await choices
        .find((button) => button.text().includes("Stella"))!
        .trigger("click");
      await choices
        .find((button) => button.text().includes("知更"))!
        .trigger("click");
      await wrapper.get("#turn-policy").setValue("moderator");
      await wrapper.get("#moderator").setValue("persona-researcher");
      await wrapper.get('[aria-label="下移Stella"]').trigger("click");
      await wrapper.get("form").trigger("submit");
      await flushPromises();
      await vi.waitFor(() =>
        expect(router.currentRoute.value.fullPath).toBe(
          path.includes("from=contacts") ? "/chats?panel=contacts" : "/spaces",
        ),
      );
      const space = (await db.spaces.toArray())[0]!;
      expect(space.name).toBe("产品评审室");
      const members = (
        await db.space_members.where("spaceId").equals(space.id).toArray()
      ).sort((a, b) => a.sortOrder - b.sortOrder);
      expect(members.map((member) => member.personaId)).toEqual([
        "persona-researcher",
        "persona-stella",
      ]);
      expect(members[0]?.isModerator).toBe(true);
      expect(router.currentRoute.value.fullPath).toBe(
        path.includes("from=contacts") ? "/chats?panel=contacts" : "/spaces",
      );
      wrapper.unmount();
    },
  );

  it("任务编辑保留提示词和时区，拒绝无效时区以及没有星期的周任务", async () => {
    vi.spyOn(
      taskNotifications,
      "getSystemNotificationPermission",
    ).mockResolvedValue("granted");
    const { wrapper, router } = await mounted(TaskEditView, "/tasks/new/edit");
    await wrapper.get("#task-name").setValue("每周复盘");
    await wrapper.get("#target").setValue("persona-stella");
    await wrapper.get("#task-prompt").setValue("帮助我回顾本周的收获。");
    await wrapper.get("#timezone").setValue("invalid/timezone");
    await wrapper.get("form").trigger("submit");
    expect(wrapper.get('[role="alert"]').text()).toContain("IANA 时区");
    await wrapper.get("#timezone").setValue("Asia/Shanghai");
    await wrapper.get('input[value="weekly"]').setValue();
    for (const button of wrapper.findAll(".weekday-buttons button.selected"))
      await button.trigger("click");
    await wrapper.get("form").trigger("submit");
    expect(wrapper.get('[role="alert"]').text()).toContain("至少选择一天");
    await wrapper.get('[aria-label="星期日"]').trigger("click");
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    await vi.waitFor(() =>
      expect(router.currentRoute.value.path).toBe("/tasks"),
    );
    const saved = (await db.schedules.toArray())[0]!;
    expect(saved.weekdays).toEqual([0]);
    expect(saved.timezone).toBe("Asia/Shanghai");
    expect(saved.prompt).toBe("帮助我回顾本周的收获。");
    expect(saved.nextRunAt).toBeGreaterThan(Date.now());
    expect(router.currentRoute.value.path).toBe("/tasks");
    wrapper.unmount();
  });
});
