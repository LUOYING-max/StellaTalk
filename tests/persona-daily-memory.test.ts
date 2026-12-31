import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import Dexie from "dexie";
import { db } from "../src/data/db";
import { seedTestPersonas } from "./fixtures/personas";
import { useWorkspaceStore } from "../src/stores/workspace";
import {
  appendDailyMemory,
  hasDailyMemory,
  memoryEditorText,
} from "../src/core/memory/daily-text";
import PersonasView from "../src/views/personas/PersonasView.vue";
import { dailyMemoryRuntime } from "../src/core/memory/daily";

beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
  await seedTestPersonas();
  setActivePinia(createPinia());
  await useWorkspaceStore().init();
});
afterAll(async () => {
  await db.delete();
});

async function mounted() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: ["/settings/personas", "/settings/connections", "/chats/:id"].map(
      (path) => ({ path, component: { template: "<div />" } }),
    ),
  });
  await router.push("/settings/personas");
  await router.isReady();
  const wrapper = mount(PersonasView, {
    global: {
      plugins: [router],
      stubs: {
        AppDialog: {
          props: ["title"],
          template:
            '<section><h2>{{ title }}</h2><slot /><slot name="footer" /></section>',
        },
        DailyMemorySettings: {
          props: ["personaId", "disabled"],
          emits: ["written"],
          template:
            '<button type="button" aria-label="刷新每日记忆" @click="$emit(\'written\')">刷新每日记忆</button>',
        },
      },
    },
  });
  await flushPromises();
  return wrapper;
}

describe("伙伴编辑与每日记忆并发", () => {
  it("新建未保存的伙伴不启动自动记忆，保存过的伙伴可查看设置", async () => {
    const view = await mounted();
    await view
      .findAll("button")
      .find((button) => button.text() === "创建伙伴")!
      .trigger("click");
    expect(view.find('[aria-label="刷新每日记忆"]').exists()).toBe(false);
    await view
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    await view.get('[aria-label="编辑Stella"]').trigger("click");
    expect(view.find('[aria-label="刷新每日记忆"]').exists()).toBe(true);
    await view.get("#persona-memory-tab").trigger("click");
    await view.get('[aria-label="编辑长期记忆"]').trigger("click");
    await flushPromises();
    expect(view.find('[aria-label="刷新每日记忆"]').exists()).toBe(false);
    expect(view.find("#persona-long-memory").exists()).toBe(true);
    view.unmount();
  });

  it("保存手动编辑时保留编辑期间新增的每日记忆，不恢复主动删除的旧片段", async () => {
    const original = appendDailyMemory(
      "旧的手动记忆",
      "2026-11-10",
      "旧日相处",
    );
    await db.personas.update("persona-stella", { memory: original });
    await useWorkspaceStore().refresh();
    const view = await mounted();
    await view.get('[aria-label="编辑Stella"]').trigger("click");
    await view.get("#persona-name").setValue("新的名字");
    await view.get("#persona-memory-tab").trigger("click");
    await view.get('[aria-label="编辑长期记忆"]').trigger("click");
    await flushPromises();
    await view.get("#persona-long-memory").setValue("手动改好的偏好");
    await view.get(".document-heading .btn.primary").trigger("click");
    await flushPromises();
    await db.personas.update("persona-stella", {
      memory: appendDailyMemory(original, "2026-11-11", "今天一起讨论了旅行"),
    });
    await view.get("#persona-form").trigger("submit");
    await vi.waitFor(async () => {
      expect((await db.personas.get("persona-stella"))?.name).toBe("新的名字");
    });
    const saved = await db.personas.get("persona-stella");
    expect(saved?.name).toBe("新的名字");
    expect(saved?.memory).toContain("手动改好的偏好");
    expect(saved?.memory).toContain("今天一起讨论了旅行");
    expect(saved?.memory).not.toContain("旧日相处");
    expect(saved?.memory).not.toContain("旧的手动记忆");
    view.unmount();
  });

  it("自动记忆写入通知只追加新片段，不覆盖仍在输入的草稿", async () => {
    await db.personas.update("persona-stella", { memory: "旧记忆" });
    await useWorkspaceStore().refresh();
    const view = await mounted();
    await view.get('[aria-label="编辑Stella"]').trigger("click");
    await view.get("#persona-memory-tab").trigger("click");
    await view.get('[aria-label="编辑长期记忆"]').trigger("click");
    await flushPromises();
    await view.get("#persona-long-memory").setValue("尚未保存的新偏好");
    await db.personas.update("persona-stella", {
      memory: appendDailyMemory("旧记忆", "2026-11-11", "新的共同约定"),
    });
    dailyMemoryRuntime.revision++;
    await flushPromises();
    const text = view.get<HTMLTextAreaElement>("#persona-long-memory").element
      .value;
    expect(text).toContain("尚未保存的新偏好");
    expect(text).toContain("新的共同约定");
    expect(text).not.toContain("旧记忆");
    expect(text).not.toContain("<!--");
    view.unmount();
  });

  it("记忆卡和编辑框隐藏内部边界，手动修正后保存仍能识别日期而不重复", async () => {
    const raw = appendDailyMemory("用户喜欢花", "2026-11-11", "原本约定去海边");
    await db.personas.update("persona-stella", { memory: raw });
    await useWorkspaceStore().refresh();
    const view = await mounted();
    await view.get('[aria-label="编辑Stella"]').trigger("click");
    expect(
      view.get(".memory-details .persona-document-excerpt").text(),
    ).not.toContain("<!--");
    await view.get("#persona-memory-tab").trigger("click");
    await view.get('[aria-label="编辑长期记忆"]').trigger("click");
    await flushPromises();
    const textarea = view.get<HTMLTextAreaElement>("#persona-long-memory");
    expect(textarea.element.value).toBe(memoryEditorText(raw));
    expect(textarea.element.value).not.toContain("<!--");
    await textarea.setValue(
      textarea.element.value.replace("原本约定去海边", "用户修正为去公园"),
    );
    await view.get(".document-heading .btn.primary").trigger("click");
    await flushPromises();
    await view.get("#persona-form").trigger("submit");
    await vi.waitFor(async () => {
      expect((await db.personas.get("persona-stella"))?.memory).toContain(
        "用户修正为去公园",
      );
    });
    const saved = (await db.personas.get("persona-stella"))!.memory!;
    expect(saved).not.toContain("原本约定去海边");
    expect(saved.match(/2026-11-11 · 相处记忆/g)).toHaveLength(1);
    expect(hasDailyMemory(saved, "2026-11-11")).toBe(true);
    expect(appendDailyMemory(saved, "2026-11-11", "重复的归档")).toBe(saved);
    view.unmount();
  });

  it("看到新归档后主动删掉它，保存不会把它补回来", async () => {
    await db.personas.update("persona-stella", { memory: "用户偏好" });
    await useWorkspaceStore().refresh();
    const view = await mounted();
    await view.get('[aria-label="编辑Stella"]').trigger("click");
    await view.get("#persona-memory-tab").trigger("click");
    await view.get('[aria-label="编辑长期记忆"]').trigger("click");
    await flushPromises();
    await db.personas.update("persona-stella", {
      memory: appendDailyMemory("用户偏好", "2026-11-11", "刚刚完成的归档"),
    });
    dailyMemoryRuntime.revision++;
    await flushPromises();
    expect(
      view.get<HTMLTextAreaElement>("#persona-long-memory").element.value,
    ).toContain("刚刚完成的归档");
    await view.get("#persona-long-memory").setValue("用户选择只保留偏好");
    await view.get(".document-heading .btn.primary").trigger("click");
    await flushPromises();
    await view.get("#persona-form").trigger("submit");
    await vi.waitFor(async () => {
      expect((await db.personas.get("persona-stella"))?.memory).toBe(
        "用户选择只保留偏好",
      );
    });
    view.unmount();
  });

  it("连续刷新乱序返回不会倒退编辑基线或恢复后来主动删除的归档", async () => {
    const persona = (await db.personas.get("persona-stella"))!;
    const first = appendDailyMemory("", "2026-11-10", "第一日的新记忆");
    const latest = appendDailyMemory(first, "2026-11-11", "第二日的新记忆");
    const view = await mounted();
    await view.get('[aria-label="编辑Stella"]').trigger("click");
    await view.get("#persona-memory-tab").trigger("click");
    await view.get('[aria-label="编辑长期记忆"]').trigger("click");
    await flushPromises();
    await db.personas.update(persona.id, { memory: latest });
    let resolveFirst!: (value: typeof persona) => void;
    let resolveLatest!: (value: typeof persona) => void;
    const firstRead = new Promise<typeof persona>((resolve) => {
      resolveFirst = resolve;
    });
    const latestRead = new Promise<typeof persona>((resolve) => {
      resolveLatest = resolve;
    });
    vi.spyOn(db.personas, "get")
      .mockReturnValueOnce(Dexie.Promise.resolve(firstRead))
      .mockReturnValueOnce(Dexie.Promise.resolve(latestRead));
    dailyMemoryRuntime.revision++;
    await flushPromises();
    dailyMemoryRuntime.revision++;
    await flushPromises();
    resolveLatest({ ...persona, memory: latest });
    await flushPromises();
    expect(
      view.get<HTMLTextAreaElement>("#persona-long-memory").element.value,
    ).toContain("第二日的新记忆");
    resolveFirst({ ...persona, memory: first });
    await flushPromises();
    await view.get("#persona-long-memory").setValue("只保留用户选择的偏好");
    await view.get(".document-heading .btn.primary").trigger("click");
    await flushPromises();
    await view.get("#persona-form").trigger("submit");
    await vi.waitFor(async () => {
      expect((await db.personas.get(persona.id))?.memory).toBe(
        "只保留用户选择的偏好",
      );
    });
    view.unmount();
  });
});
