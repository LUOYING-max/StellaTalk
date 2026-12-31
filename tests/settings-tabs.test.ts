import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import DataView from "../src/views/settings/DataView.vue";
import TasksView from "../src/views/schedules/TasksView.vue";
import { useWorkspaceStore } from "../src/stores/workspace";
import { db } from "../src/data/db";

vi.mock("../src/core/scheduler", () => ({
  nextOccurrence: () => Date.now() + 3600000,
  runScheduleNow: vi.fn(),
  scanDueTasks: vi.fn(),
  schedulerRuntime: { error: "" },
}));

let wrapper: VueWrapper | undefined;
beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
  setActivePinia(createPinia());
  const store = useWorkspaceStore();
  await store.init();
  vi.spyOn(store, "refresh").mockResolvedValue(undefined);
});
afterEach(async () => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
  await db.delete();
});

async function opened(path = "/settings/data") {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/settings/data", component: DataView },
      ...[
        "/settings/connections",
        "/settings/personas",
        "/settings/agent-tools",
        "/settings/computer",
        "/proactive",
      ].map((path) => ({ path, component: { template: "<div />" } })),
      { path: "/tasks", component: TasksView },
      { path: "/tasks/:id/edit", component: { template: "<div />" } },
    ],
  });
  await router.push(path);
  await router.isReady();
  wrapper = mount(
    { template: "<RouterView />" },
    {
      global: {
        plugins: [router],
        stubs: { BackgroundExecutionSettings: true, NativeTaskSettings: true },
      },
    },
  );
  await flushPromises();
  return { view: wrapper, router };
}

describe("简化设置首页后保留功能路由", () => {
  it("设置页不再重复展示能力入口，定时任务仍可访问且可返回设置首页", async () => {
    const { view, router } = await opened();
    expect(view.find("#workspace-title").exists()).toBe(false);
    expect(view.find('.workspace-panel').exists()).toBe(false);
    expect(view.find('a[href="/tasks"]').exists()).toBe(false);
    await router.push("/tasks");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/tasks");
    expect(view.get("h1").text()).toBe("定时任务");
    expect(view.get(".page-heading a").attributes("href")).toBe(
      "/tasks/new/edit",
    );
    expect(view.get(".task-heading").text()).toContain("全部任务");
    expect(view.get(".task-heading").text()).toContain("已启用");
    expect(view.get(".run-history").text()).toContain("运行记录");
    expect(view.get(".empty-tasks").text()).toContain("暂无任务");
    router.back();
    await vi.waitFor(() =>
      expect(router.currentRoute.value.path).toBe("/settings/data"),
    );
    await flushPromises();
    expect(view.get("h1").text()).toBe("设置");
    expect(view.find('a[href="/tasks"]').exists()).toBe(false);
    expect(view.find('.appearance-panel').exists()).toBe(true);
    expect(view.find('.chat-panel').exists()).toBe(true);
  });
});
