import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import AgentCapabilities from "../src/components/AgentCapabilities.vue";
import PersonasView from "../src/views/personas/PersonasView.vue";
import { listMcpServers } from "../src/core/agent/mcp";
import { useWorkspaceStore } from "../src/stores/workspace";
import type { Persona } from "../src/data/models";
import { createDefaultAgentConfiguration } from "../src/core/agent/configuration";

vi.mock("../src/core/agent/mcp", () => ({ listMcpServers: vi.fn() }));
vi.mock("vue-router", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useRoute: () => ({ query: {}, path: "/personas", hash: "" }),
}));
let wrapper: VueWrapper | undefined;
beforeEach(() => {
  vi.mocked(listMcpServers).mockReset();
  vi.mocked(listMcpServers).mockResolvedValue([
    {
      id: "search",
      name: "资料搜索",
      url: "https://example.com/mcp",
      enabled: true,
      hasToken: true,
    },
  ]);
  setActivePinia(createPinia());
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});
const stubs = {
  RouterLink: { template: "<a><slot /></a>" },
  UserAvatar: true,
  AppDialog: { template: "<section><slot /><slot name='footer' /></section>" },
};
async function expandExtensions(view: VueWrapper) {
  view.get<HTMLDetailsElement>(".agent-capabilities").element.open = true;
  view.get<HTMLDetailsElement>(".mcp-options").element.open = true;
  await view.get(".mcp-options").trigger("toggle");
  await flushPromises();
}
describe("伙伴能力设置", () => {
  it("启用基础能力不读取扩展服务，展开高级扩展才加载MCP", async () => {
    wrapper = mount(AgentCapabilities, {
      props: { modelValue: { enabled: false, tools: [], maxToolCalls: 3 } },
      global: { stubs },
    });
    expect(
      wrapper.get<HTMLDetailsElement>(".agent-capabilities").element.open,
    ).toBe(false);
    expect(listMcpServers).not.toHaveBeenCalled();
    wrapper.get<HTMLDetailsElement>(".agent-capabilities").element.open = true;
    await wrapper.get(".agent-capabilities").trigger("toggle");
    expect(listMcpServers).not.toHaveBeenCalled();
    await wrapper.get('[aria-label="启用伙伴能力"]').setValue(true);
    expect(wrapper.emitted("update:modelValue")?.[0]).toEqual([
      { ...createDefaultAgentConfiguration(), explicitlyDisabled: false },
    ]);
    await wrapper.setProps({
      modelValue: createDefaultAgentConfiguration(),
    });
    await flushPromises();
    expect(listMcpServers).not.toHaveBeenCalled();
    await expandExtensions(wrapper);
    expect(listMcpServers).toHaveBeenCalledOnce();
    expect(wrapper.text()).toContain("资料搜索");
  });
  it("选择服务保存权限键，并生成新数组以保护原始设置", async () => {
    const settings = { enabled: true, tools: ["read_memory"], maxToolCalls: 3 };
    wrapper = mount(AgentCapabilities, {
      props: { modelValue: settings },
      global: { stubs },
    });
    await expandExtensions(wrapper);
    const service = wrapper
      .findAll(".capability-option")
      .find((label) => label.text().includes("资料搜索"))!;
    await service.get("input").setValue(true);
    const updated = wrapper.emitted("update:modelValue")?.[0]?.[0];
    expect(updated).toEqual({
      enabled: true,
      tools: ["read_memory", "mcp:search"],
      maxToolCalls: 3,
    });
    expect(settings.tools).toEqual(["read_memory"]);
    expect(wrapper.emitted("mcp-change")?.[0]).toEqual([["mcp:search"]]);
  });
  it("父组件尚未回传配置时，连续操作不会覆盖刚勾选的 MCP", async () => {
    wrapper = mount(AgentCapabilities, {
      props: {
        modelValue: { enabled: true, tools: ["read_memory"], maxToolCalls: 3 },
      },
      global: { stubs },
    });
    await expandExtensions(wrapper);
    const service = wrapper
      .findAll(".capability-option")
      .find((label) => label.text().includes("资料搜索"))!;
    const serviceUpdate = service.get("input").setValue(true);
    const limitUpdate = wrapper
      .get('[aria-label="每次回复最多使用工具次数"]')
      .setValue("5");
    await Promise.all([serviceUpdate, limitUpdate]);
    expect(wrapper.emitted("update:modelValue")?.at(-1)).toEqual([
      {
        enabled: true,
        tools: ["read_memory", "mcp:search"],
        maxToolCalls: 5,
      },
    ]);
  });
  it("扩展列表稍后加载时保留外部更新的选择，且取消仅影响对应服务", async () => {
    let finish: (servers: Awaited<ReturnType<typeof listMcpServers>>) => void;
    vi.mocked(listMcpServers).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    wrapper = mount(AgentCapabilities, {
      props: { modelValue: createDefaultAgentConfiguration() },
      global: { stubs },
    });
    await expandExtensions(wrapper);
    await wrapper.setProps({
      modelValue: {
        enabled: true,
        tools: ["read_memory", "mcp:search", "mcp:missing"],
        maxToolCalls: 4,
      },
    });
    finish!([
      {
        id: "search",
        name: "资料搜索",
        url: "https://example.com/mcp",
        enabled: true,
        hasToken: false,
      },
    ]);
    await flushPromises();
    const service = wrapper
      .findAll(".capability-option")
      .find((label) => label.text().includes("资料搜索"))!;
    expect(service.get<HTMLInputElement>("input").element.checked).toBe(true);
    expect(
      wrapper
        .findAll(".capability-option")
        .filter((label) => label.text().includes("不可用的服务")),
    ).toHaveLength(1);
    await service.get("input").setValue(false);
    expect(wrapper.emitted("update:modelValue")?.at(-1)).toEqual([
      { enabled: true, tools: ["read_memory", "mcp:missing"], maxToolCalls: 4 },
    ]);
  });
  it("禁用期间忽略来自控件的配置更新", async () => {
    wrapper = mount(AgentCapabilities, {
      props: { modelValue: createDefaultAgentConfiguration(), disabled: true },
      global: { stubs },
    });
    await expandExtensions(wrapper);
    await wrapper.get('[aria-label="启用伙伴能力"]').trigger("change");
    await wrapper
      .get('[aria-label="每次回复最多使用工具次数"]')
      .trigger("change");
    const service = wrapper
      .findAll(".capability-option")
      .find((label) => label.text().includes("资料搜索"))!;
    await service.get("input").setValue(true);
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    expect(wrapper.emitted("mcp-change")).toBeUndefined();
  });
  it("取消缺失 MCP 服务也发出独立选择更新，不携带内置工具", async () => {
    wrapper = mount(AgentCapabilities, {
      props: {
        modelValue: {
          enabled: true,
          tools: ["read_memory", "mcp:missing"],
          maxToolCalls: 3,
        },
      },
      global: { stubs },
    });
    await expandExtensions(wrapper);
    const missing = wrapper
      .findAll(".capability-option")
      .find((label) => label.text().includes("不可用的服务"))!;
    await missing.get("input").setValue(false);
    expect(wrapper.emitted("mcp-change")?.[0]).toEqual([[]]);
  });
  it("角色编辑和取消均不直接修改已保存角色的嵌套能力", async () => {
    const store = useWorkspaceStore();
    const persona: Persona = {
      id: "p1",
      name: "星星",
      avatar: "星",
      description: "",
      systemPrompt: "陪伴",
      connectionId: "",
      model: "",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: true,
      agent: { enabled: true, tools: ["read_memory"], maxToolCalls: 3 },
      createdAt: 1,
      updatedAt: 1,
    };
    store.personas = [persona];
    wrapper = mount(PersonasView, { global: { stubs } });
    await wrapper.get('[aria-label="编辑星星"]').trigger("click");
    await flushPromises();
    const memory = () =>
      wrapper!
        .findAll(".capability-option")
        .find((item) => item.text().includes("查阅记忆"))!
        .get<HTMLInputElement>("input");
    await memory().setValue(false);
    await wrapper.get('[aria-label="每次回复最多使用工具次数"]').setValue("5");
    expect(store.personas[0]?.agent).toEqual({
      enabled: true,
      tools: ["read_memory"],
      maxToolCalls: 3,
    });
    await wrapper
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    expect(store.personas[0]?.agent?.tools).toEqual(["read_memory"]);
    await wrapper.get('[aria-label="编辑星星"]').trigger("click");
    expect(memory().element.checked).toBe(true);
    expect(
      wrapper.get<HTMLSelectElement>('[aria-label="每次回复最多使用工具次数"]')
        .element.value,
    ).toBe("3");
  });
  it.each([
    undefined,
    { enabled: false, tools: [], maxToolCalls: 3 },
    { enabled: true, tools: ["read_memory"], maxToolCalls: 5 },
  ])(
    "旧配置%j和新角色都默认启用基础能力且不加载MCP",
    async (agent) => {
      const store = useWorkspaceStore();
      store.personas = [
        {
          id: "legacy",
          name: "旧伙伴",
          avatar: "星",
          description: "",
          systemPrompt: "陪伴",
          connectionId: "",
          model: "",
          temperature: 0.7,
          maxOutputTokens: 1024,
          memoryEnabled: true,
          createdAt: 1,
          updatedAt: 1,
          agent,
        },
      ];
      wrapper = mount(PersonasView, { global: { stubs } });
      await wrapper.get('[aria-label="编辑旧伙伴"]').trigger("click");
      expect(
        wrapper.get<HTMLDetailsElement>(".agent-capabilities").element.open,
      ).toBe(false);
      expect(
        wrapper.get<HTMLInputElement>('[aria-label="启用伙伴能力"]').element
          .checked,
      ).toBe(true);
      expect(
        wrapper.findAll(".capability-option")
          .find((item) => item.text().includes("发送图片与表情"))!
          .get<HTMLInputElement>("input").element.checked,
      ).toBe(true);
      await wrapper
        .findAll("button")
        .find((button) => button.text() === "取消")!
        .trigger("click");
      await wrapper
        .findAll("button")
        .find((button) => button.text().includes("创建伙伴"))!
        .trigger("click");
      expect(
        wrapper.get<HTMLDetailsElement>(".agent-capabilities").element.open,
      ).toBe(false);
      expect(
        wrapper.get<HTMLInputElement>('[aria-label="启用伙伴能力"]').element
          .checked,
      ).toBe(true);
      expect(listMcpServers).not.toHaveBeenCalled();
    },
  );

  it("关闭发图后保存明确选择，整体能力重新开启也不重置发图", async () => {
    wrapper = mount(AgentCapabilities, {
      props: { modelValue: createDefaultAgentConfiguration() },
      global: { stubs },
    });
    const media = () => wrapper!.findAll(".capability-option")
      .find((item) => item.text().includes("发送图片与表情"))!
      .get<HTMLInputElement>("input");
    await media().setValue(false);
    const disabled = wrapper.emitted("update:modelValue")!.at(-1)![0] as NonNullable<Persona["agent"]>;
    expect(disabled.mediaExplicitlyDisabled).toBe(true);
    expect(disabled.tools).not.toContain("send_media");
    await wrapper.setProps({ modelValue: disabled });
    await wrapper.get('[aria-label="启用伙伴能力"]').setValue(false);
    await wrapper.get('[aria-label="启用伙伴能力"]').setValue(true);
    const reopened = wrapper.emitted("update:modelValue")!.at(-1)![0] as NonNullable<Persona["agent"]>;
    expect(reopened.enabled).toBe(true);
    expect(reopened.mediaExplicitlyDisabled).toBe(true);
    expect(reopened.tools).not.toContain("send_media");
    await wrapper.setProps({ modelValue: reopened });
    await media().setValue(true);
    const enabled = wrapper.emitted("update:modelValue")!.at(-1)![0] as NonNullable<Persona["agent"]>;
    expect(enabled.mediaExplicitlyDisabled).toBe(false);
    expect(enabled.tools).toContain("send_media");
  });
});
