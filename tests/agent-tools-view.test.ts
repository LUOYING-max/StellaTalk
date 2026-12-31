import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import AgentToolsView from "../src/views/settings/AgentToolsView.vue";
import {
  deleteMcpServer,
  listMcpServers,
  saveMcpServer,
  testMcpServer,
} from "../src/core/agent/mcp";

vi.mock("../src/core/agent/mcp", () => ({
  listMcpServers: vi.fn(),
  saveMcpServer: vi.fn(),
  deleteMcpServer: vi.fn(),
  testMcpServer: vi.fn(),
}));
const server = {
  id: "search",
  name: "资料搜索",
  url: "https://example.com/mcp",
  enabled: true,
  hasToken: true,
};
let wrapper: VueWrapper | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listMcpServers).mockResolvedValue([{ ...server }]);
  vi.mocked(saveMcpServer).mockResolvedValue({ ...server });
  vi.mocked(deleteMcpServer).mockResolvedValue(undefined);
  vi.mocked(testMcpServer).mockResolvedValue([
    {
      serverId: "search",
      serverName: "资料搜索",
      name: "search_web",
      description: "查找网页资料",
      inputSchema: {},
    },
  ]);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});
async function opened() {
  wrapper = mount(AgentToolsView, {
    global: {
      stubs: {
        AppDialog: {
          template:
            "<section class='dialog'><slot /><slot name='footer' /></section>",
        },
      },
    },
  });
  await flushPromises();
  await wrapper.get("#mcp-installed-tab").trigger("click");
  return wrapper;
}
describe("工具服务管理", () => {
  it("明确选择清除凭据后提交空字符串，并阻止同时输入新凭据", async () => {
    const view = await opened();
    await view.get('[aria-label="编辑资料搜索"]').trigger("click");
    const clear = view
      .findAll("label")
      .find((label) => label.text() === "清除已保存的凭据")!
      .get("input");
    await view.get("#agent-server-token").setValue("replacement-token");
    expect(clear.attributes("disabled")).toBeDefined();
    await view.get("#agent-server-token").setValue("");
    await clear.setValue(true);
    expect(
      view.get("#agent-server-token").attributes("disabled"),
    ).toBeDefined();
    await view.get("#agent-server-form").trigger("submit");
    await flushPromises();
    expect(saveMcpServer).toHaveBeenCalledWith(
      {
        id: "search",
        name: "资料搜索",
        url: "https://example.com/mcp",
        enabled: true,
        token: "",
      },
      expect.any(AbortSignal),
    );
  });
  it("已有凭据不回填，留空保存时不发送替换值", async () => {
    const view = await opened();
    await view.get('[aria-label="编辑资料搜索"]').trigger("click");
    expect(
      view.get<HTMLInputElement>("#agent-server-token").element.value,
    ).toBe("");
    expect(view.get("#agent-server-token").attributes("type")).toBe("password");
    await view.get("#agent-server-name").setValue("新的搜索服务");
    await view.get("#agent-server-form").trigger("submit");
    await flushPromises();
    expect(saveMcpServer).toHaveBeenCalledWith(
      {
        id: "search",
        name: "新的搜索服务",
        url: "https://example.com/mcp",
        enabled: true,
      },
      expect.any(AbortSignal),
    );
    expect(view.find("#agent-server-token").exists()).toBe(false);
  });
  it("连接测试显示服务实际返回的工具，并保留失败状态", async () => {
    const view = await opened();
    await view
      .findAll("button")
      .find((button) => button.text() === "测试连接")!
      .trigger("click");
    await flushPromises();
    expect(testMcpServer).toHaveBeenCalledWith(
      "search",
      expect.any(AbortSignal),
    );
    expect(view.text()).toContain("连接成功 · 1 个工具");
    expect(view.text()).toContain("search_web");
    vi.mocked(testMcpServer).mockRejectedValueOnce(
      new Error("服务身份验证失败"),
    );
    await view
      .findAll("button")
      .find((button) => button.text() === "测试连接")!
      .trigger("click");
    await flushPromises();
    expect(view.text()).toContain("服务身份验证失败");
    expect(view.text()).not.toContain("连接成功");
  });
  it("删除前展示具体服务，取消后不发请求，确认后删除并重新读取", async () => {
    const view = await opened();
    await view.get('[aria-label="删除资料搜索"]').trigger("click");
    expect(view.get(".dialog").text()).toContain("资料搜索");
    expect(deleteMcpServer).not.toHaveBeenCalled();
    await view
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    expect(deleteMcpServer).not.toHaveBeenCalled();
    await view.get('[aria-label="删除资料搜索"]').trigger("click");
    vi.mocked(listMcpServers).mockResolvedValueOnce([]);
    await view
      .findAll("button")
      .find((button) => button.text() === "删除服务")!
      .trigger("click");
    await flushPromises();
    expect(deleteMcpServer).toHaveBeenCalledWith(
      "search",
      expect.any(AbortSignal),
    );
    expect(view.text()).toContain("还没有工具服务");
  });
  it("服务地址无效时保留草稿并阻止保存", async () => {
    const view = await opened();
    await view.get('[aria-label="编辑资料搜索"]').trigger("click");
    await view.get("#agent-server-url").setValue("http://example.com/mcp");
    await view.get("#agent-server-form").trigger("submit");
    expect(saveMcpServer).not.toHaveBeenCalled();
    expect(view.get('[role="alert"]').text()).toContain("HTTPS");
    expect(view.get<HTMLInputElement>("#agent-server-url").element.value).toBe(
      "http://example.com/mcp",
    );
  });
});
