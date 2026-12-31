import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter, type Router } from "vue-router";
import PersonasView from "../src/views/personas/PersonasView.vue";
import { db } from "../src/data/db";
import { seedTestPersonas } from "./fixtures/personas";
import { useWorkspaceStore } from "../src/stores/workspace";
import type { Persona } from "../src/data/models";
import * as vault from "../src/core/account/private-vault";
import {
  forgetPersonaEditorDraft,
  rememberPersonaEditorDraft,
  takePersonaEditorDraft,
} from "../src/views/personas/personaEditorDraft";

vi.mock("../src/core/agent/mcp", () => ({
  listMcpServers: vi.fn(async () => [
    {
      id: "exa",
      name: "Exa 搜索",
      url: "https://example.test/mcp",
      enabled: true,
      hasToken: false,
    },
  ]),
}));

let wrapper: VueWrapper | undefined;
let router: Router | undefined;
beforeEach(async () => {
  forgetPersonaEditorDraft();
  await db.delete();
  await db.open();
  await seedTestPersonas();
  setActivePinia(createPinia());
  await useWorkspaceStore().init();
});
afterEach(() => {
  wrapper?.unmount();
  router?.options.history.destroy();
  forgetPersonaEditorDraft();
  vi.restoreAllMocks();
});

async function openWorkspace() {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/settings/personas", component: PersonasView },
      {
        path: "/settings/connections",
        component: { template: "<p>连接管理</p>" },
      },
      {
        path: "/settings/agent-tools",
        component: { template: "<p>MCP 商店</p>" },
      },
    ],
  });
  await router.push("/settings/personas");
  await router.isReady();
  wrapper = mount(
    { template: "<RouterView />" },
    {
      global: {
        plugins: [router],
        stubs: {
          AppDialog: {
            template: '<section><slot /><slot name="footer" /></section>',
          },
        },
      },
    },
  );
  return wrapper;
}

async function exaCheckbox(view: VueWrapper) {
  view.get<HTMLDetailsElement>(".agent-capabilities").element.open = true;
  view.get<HTMLDetailsElement>(".mcp-options").element.open = true;
  await view.get(".mcp-options").trigger("toggle");
  await flushPromises();
  return view
    .findAll(".capability-option")
    .find((label) => label.text().includes("Exa 搜索"))!
    .get<HTMLInputElement>("input");
}

describe("伙伴编辑器与 MCP 商店之间的草稿交接", () => {
  it("伙伴表单保存保留主页最新封面，不把上一个伙伴的封面带给新伙伴", async () => {
    const cover = "data:image/png;base64,iVBORw0KGgo=";
    await db.personas.update("persona-stella", { cover });
    await useWorkspaceStore().refresh();
    const view = await openWorkspace();
    await view.get('[aria-label="编辑Stella"]').trigger("click");
    // The homepage can change the cover after this form draft was opened.
    await db.personas.update("persona-stella", { cover: "" });
    await view.get("#persona-form").trigger("submit");
    await vi.waitFor(() =>
      expect(view.find("#persona-form").exists()).toBe(false),
    );
    expect((await db.personas.get("persona-stella"))?.cover).toBe("");
    await db.personas.update("persona-stella", { cover });
    await useWorkspaceStore().refresh();
    await view.get('[aria-label="编辑Stella"]').trigger("click");
    await view
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    await view
      .findAll("button")
      .find((button) => button.text().includes("创建伙伴"))!
      .trigger("click");
    await view.get("#persona-name").setValue("没有封面的新伙伴");
    await view.get("#persona-form").trigger("submit");
    await vi.waitFor(() =>
      expect(view.find("#persona-form").exists()).toBe(false),
    );
    expect(
      (await db.personas.toArray()).find(
        (persona) => persona.name === "没有封面的新伙伴",
      )?.cover,
    ).toBeUndefined();
  });

  it.each(["existing", "new"] as const)(
    "%s 伙伴往返商店保留表单草稿，已有伙伴的 MCP 单独保存",
    async (kind) => {
      const original = await db.personas.toArray();
      const view = await openWorkspace();
      if (kind === "existing")
        await view.get('[aria-label="编辑Stella"]').trigger("click");
      else
        await view
          .findAll("button")
          .find((button) => button.text().includes("创建伙伴"))!
          .trigger("click");
      await view.get("#persona-name").setValue("尚未保存的 MCP 草稿");
      await (await exaCheckbox(view)).setValue(true);
      await view
        .get('.service-heading a[href="/settings/agent-tools"]')
        .trigger("click");
      await flushPromises();
      expect(router!.currentRoute.value.path).toBe("/settings/agent-tools");
      expect(view.find("#persona-form").exists()).toBe(false);
      router!.back();
      await vi.waitFor(() =>
        expect(view.find("#persona-form").exists()).toBe(true),
      );
      expect(view.get<HTMLInputElement>("#persona-name").element.value).toBe(
        "尚未保存的 MCP 草稿",
      );
      expect((await exaCheckbox(view)).element.checked).toBe(true);
      if (kind === "existing")
        await vi.waitFor(async () =>
          expect(
            (await db.personas.get("persona-stella"))?.agent?.tools,
          ).toContain("mcp:exa"),
        );
      else expect(await db.personas.toArray()).toEqual(original);
      const persisted = await db.personas.toArray();
      expect(
        persisted.find((persona) => persona.id === "persona-stella")?.name,
      ).toBe("Stella");
      await view
        .findAll("button")
        .find((button) => button.text() === "取消")!
        .trigger("click");
      await view.get('[aria-label="编辑Stella"]').trigger("click");
      expect(view.get<HTMLInputElement>("#persona-name").element.value).toBe(
        "Stella",
      );
      expect((await exaCheckbox(view)).element.checked).toBe(
        kind === "existing",
      );
      expect(await db.personas.toArray()).toEqual(persisted);
    },
  );

  it("勾选和取消 MCP 不需保存伙伴，且不提交名字、内置工具或调用次数草稿", async () => {
    await db.personas.update("persona-stella", {
      agent: { enabled: true, tools: ["read_memory"], maxToolCalls: 4 },
    });
    await useWorkspaceStore().refresh();
    const view = await openWorkspace();
    await view.get('[aria-label="编辑Stella"]').trigger("click");
    await view.get("#persona-name").setValue("不应自动保存的名字");
    const exa = await exaCheckbox(view);
    const memory = view
      .findAll(".capability-option")
      .find((option) => option.text().includes("查阅记忆"))!
      .get<HTMLInputElement>("input");
    await memory.setValue(false);
    await view.get('[aria-label="每次回复最多使用工具次数"]').setValue("6");
    await exa.setValue(true);
    await vi.waitFor(() => expect(view.text()).toContain("MCP 选择已保存"));
    expect(await db.personas.get("persona-stella")).toMatchObject({
      name: "Stella",
      agent: { tools: ["read_memory", "send_media", "mcp:exa"], maxToolCalls: 4 },
    });
    expect(view.get<HTMLInputElement>("#persona-name").element.value).toBe(
      "不应自动保存的名字",
    );
    expect(memory.element.checked).toBe(false);
    expect(
      view.get<HTMLSelectElement>('[aria-label="每次回复最多使用工具次数"]')
        .element.value,
    ).toBe("6");
    await view
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    await view.get('[aria-label="编辑Stella"]').trigger("click");
    const savedExa = await exaCheckbox(view);
    expect(savedExa.element.checked).toBe(true);
    await savedExa.setValue(false);
    await vi.waitFor(() => expect(view.text()).toContain("MCP 选择已保存"));
    expect((await db.personas.get("persona-stella"))?.agent?.tools).toEqual([
      "read_memory",
      "send_media",
    ]);
  });

  it("保存失败会回退勾选并显示错误，可重试且不产生虚假成功", async () => {
    const view = await openWorkspace();
    await view.get('[aria-label="编辑Stella"]').trigger("click");
    const exa = await exaCheckbox(view);
    const original = await db.personas.get("persona-stella");
    vi.spyOn(vault, "saveCloudPersonaMcpSelection").mockRejectedValueOnce(
      new Error("网络暂时不可用"),
    );
    await exa.setValue(true);
    await vi.waitFor(() =>
      expect(view.get('[role="alert"]').text()).toContain("网络暂时不可用"),
    );
    expect(exa.element.checked).toBe(false);
    expect(view.text()).not.toContain("MCP 选择已保存");
    expect(await db.personas.get("persona-stella")).toEqual(original);
    await view
      .findAll("button")
      .find((button) => button.text() === "重试保存")!
      .trigger("click");
    await vi.waitFor(() => expect(view.text()).toContain("MCP 选择已保存"));
    expect(exa.element.checked).toBe(true);
    expect((await db.personas.get("persona-stella"))?.agent?.tools).toContain(
      "mcp:exa",
    );
  });
  it("立即关闭再打开会接续保存中的选择，完整表单保存暂时禁用", async () => {
    await db.personas.update("persona-stella", {
      agent: {
        enabled: false,
        explicitlyDisabled: true,
        tools: ["read_memory"],
        maxToolCalls: 3,
      },
    });
    await useWorkspaceStore().refresh();
    const originalSave = vault.saveCloudPersonaMcpSelection;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(vault, "saveCloudPersonaMcpSelection").mockImplementationOnce(
      async (...args) => {
        await gate;
        return originalSave(...args);
      },
    );
    const view = await openWorkspace();
    await view.get('[aria-label="编辑Stella"]').trigger("click");
    await view.get('[aria-label="启用伙伴能力"]').setValue(true);
    await (await exaCheckbox(view)).setValue(true);
    const saveButton = () =>
      view.findAll("button").find((button) => button.text() === "保存伙伴")!;
    expect(saveButton().attributes("disabled")).toBeDefined();
    await view
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    await view.get('[aria-label="编辑Stella"]').trigger("click");
    expect((await exaCheckbox(view)).element.checked).toBe(true);
    expect(saveButton().attributes("disabled")).toBeDefined();
    release();
    await vi.waitFor(() => expect(view.text()).toContain("MCP 选择已保存"));
    expect(saveButton().attributes("disabled")).toBeUndefined();
    expect((await db.personas.get("persona-stella"))?.agent).toMatchObject({
      enabled: true,
      explicitlyDisabled: false,
      tools: ["read_memory", "mcp:exa"],
    });
  });

  it("交接只取用一次、克隆嵌套设置，并拒绝不同账号会话", async () => {
    const form = (await db.personas.get("persona-stella"))! as Persona;
    form.agent = { enabled: true, tools: ["mcp:exa"], maxToolCalls: 3 };
    rememberPersonaEditorDraft("account-a:session-a", {
      form,
      originalMemory: "",
      existing: true,
    });
    form.agent.tools.length = 0;
    expect(
      takePersonaEditorDraft("account-a:session-a")?.form.agent?.tools,
    ).toEqual(["mcp:exa"]);
    expect(takePersonaEditorDraft("account-a:session-a")).toBeUndefined();
    rememberPersonaEditorDraft("account-a:session-a", {
      form,
      originalMemory: "",
      existing: true,
    });
    expect(takePersonaEditorDraft("account-b:session-b")).toBeUndefined();
    expect(takePersonaEditorDraft("account-a:session-a")).toBeUndefined();
  });
});
