import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { seedTestPersonas } from "./fixtures/personas";
import { useWorkspaceStore } from "../src/stores/workspace";
import SpacesView from "../src/views/spaces/SpacesView.vue";
import SpaceEditView from "../src/views/spaces/SpaceEditView.vue";
import TasksView from "../src/views/schedules/TasksView.vue";
import TaskEditView from "../src/views/schedules/TaskEditView.vue";

vi.mock("../src/core/scheduler", () => ({
  localDateTimeToUtc: (local: string) => new Date(local + "Z").getTime(),
  nextOccurrence: () => Date.now() + 3600000,
  runScheduleNow: vi.fn(),
  scanDueTasks: vi.fn(),
  schedulerRuntime: { error: "" },
}));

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
    | typeof SpacesView
    | typeof SpaceEditView
    | typeof TasksView
    | typeof TaskEditView,
  path: string,
) {
  const routes = [
    "/spaces",
    "/spaces/:id/edit",
    "/tasks",
    "/tasks/:id/edit",
    "/settings/personas",
    "/chats/:id",
  ].map((path) => ({ path, component: { template: "<div />" } }));
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push(path);
  await router.isReady();
  const wrapper = mount(view, { global: { plugins: [router] } });
  await flushPromises();
  return wrapper;
}

describe("极简群聊与任务页面", () => {
  it("群聊列表直接显示成员、预算和打开操作", async () => {
    const picture =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=";
    const persona = (await db.personas.get("persona-stella"))!;
    await repository.savePersona({ ...persona, avatar: picture });
    await repository.saveSpace(
      {
        id: "minimal-group",
        name: "项目讨论",
        description: "讨论待办事项",
        icon: "◈",
        color: "#e7eee0",
        groupPrompt: "提出具体建议",
        turnPolicy: "round_robin",
        maxRounds: 2,
        maxCalls: 5,
        maxOutputTokens: 5000,
        createdAt: 1,
        updatedAt: 1,
      },
      [
        {
          spaceId: "minimal-group",
          personaId: "persona-stella",
          sortOrder: 0,
          isModerator: false,
        },
      ],
    );
    await useWorkspaceStore().refresh();
    const wrapper = await mounted(SpacesView, "/spaces");
    expect(wrapper.get("h1").text()).toContain("群聊");
    expect(wrapper.find(".space-banner").exists()).toBe(false);
    expect(wrapper.find(".eyebrow").exists()).toBe(false);
    expect(wrapper.get(".space-card").text()).toContain("Stella");
    expect(wrapper.get(".space-card").text()).toMatch(
      /2 轮\s*·\s*预计\s*2 次调用/,
    );
    expect(wrapper.get(".space-card").text()).toContain("打开群聊");
    expect(wrapper.get(".member-avatar img").attributes("src")).toBe(picture);
    expect(wrapper.text()).not.toContain("data:image");
    expect(wrapper.find('[aria-label="群聊列表"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it("群聊表单保留成员和次数设置，移除输出总额与回复估算", async () => {
    const wrapper = await mounted(SpaceEditView, "/spaces/new/edit");
    expect(wrapper.get("h1").text()).toBe("新建群聊");
    expect(wrapper.find(".eyebrow").exists()).toBe(false);
    expect(wrapper.get('label[for="space-name"]').text()).toContain("群聊名称");
    expect(wrapper.get("#rounds").attributes("max")).toBe("20");
    expect(wrapper.get("#calls").attributes("max")).toBe("100");
    expect(wrapper.find("#tokens").exists()).toBe(false);
    expect(wrapper.text()).not.toContain("总输出额度");
    expect(wrapper.text()).not.toMatch(/预计\s*\d+\s*次回复/);
    expect(wrapper.findAll(".persona-choice").length).toBeGreaterThan(0);
    const rules = wrapper.get<HTMLDetailsElement>("details.editor-details");
    expect(rules.element.open).toBe(false);
    await wrapper.get("#rounds").trigger("invalid");
    expect(rules.element.open).toBe(true);
    wrapper.unmount();
  });

  it("任务列表保留核心操作和运行记录，移除重复说明与扫描按钮", async () => {
    const wrapper = await mounted(TasksView, "/tasks");
    expect(wrapper.get("h1").text()).toBe("定时任务");
    expect(wrapper.find(".task-overview").exists()).toBe(false);
    expect(wrapper.find(".eyebrow").exists()).toBe(false);
    expect(wrapper.find(".schedule-notice").exists()).toBe(false);
    expect(wrapper.find(".page-subtitle").exists()).toBe(false);
    expect(wrapper.text()).not.toContain("检查到期任务");
    expect(wrapper.text()).toContain("运行记录");
    expect(wrapper.text()).toContain("暂无运行记录");
    expect(wrapper.find('[aria-label="消息通知"]').exists()).toBe(true);
    expect(wrapper.find('a[href="/proactive"]').exists()).toBe(false);
    expect(wrapper.findAll('a[href="/tasks/new/edit"]')).toHaveLength(1);
    expect(wrapper.find(".empty-tasks a").exists()).toBe(false);
    wrapper.unmount();
  });

  it("任务编辑保留调度限制和异常策略", async () => {
    const wrapper = await mounted(TaskEditView, "/tasks/new/edit");
    expect(wrapper.get("h1").text()).toBe("新建任务");
    expect(wrapper.find(".eyebrow").exists()).toBe(false);
    expect(wrapper.text()).toContain("网页版需保持页面打开");
    expect(wrapper.text()).toContain("执行失败可在记录中重试");
    expect(wrapper.get("#task-name").attributes("required")).toBeUndefined();
    expect(wrapper.get("#missed-policy").findAll("option")).toHaveLength(2);
    expect(wrapper.get("#target-type").text()).toContain("群聊");
    expect(wrapper.find("details").exists()).toBe(false);
    expect(wrapper.get("section.editor-details h2").text()).toBe("更多设置");
    expect(wrapper.get("#timezone").isVisible()).toBe(true);
    expect(wrapper.find(".back-link").exists()).toBe(false);
    expect(wrapper.findAll(".page-actions > *")).toHaveLength(1);
    expect(wrapper.get(".page-actions button").text()).toContain("保存任务");
    wrapper.unmount();
  });
});
