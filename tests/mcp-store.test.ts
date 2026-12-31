import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import AgentToolsView from "../src/views/settings/AgentToolsView.vue";
import { authState } from "../src/core/auth/session";
import {
  listMcpServers,
  saveMcpServer,
  deleteMcpServer,
  testMcpServer,
  type McpServer,
} from "../src/core/agent/mcp";
import { parseMcpImport } from "../src/core/agent/mcp-import";

vi.mock("../src/core/auth/session", async () => {
  const { reactive } = await import("vue");
  return {
    authState: reactive({
      status: "authenticated",
      user: { id: "account-a" },
      accessToken: "token-a",
    }),
  };
});
vi.mock("../src/core/agent/mcp", () => ({
  listMcpServers: vi.fn(),
  saveMcpServer: vi.fn(),
  deleteMcpServer: vi.fn(),
  testMcpServer: vi.fn(),
}));
vi.mock("../src/core/agent/mcp-catalog", () => ({
  MCP_CATALOG: [
    {
      id: "reading",
      name: "文档阅读",
      description: "读取网站和公开资料。",
      category: "搜索与阅读",
      icon: "search",
      url: "https://reading.example/mcp",
      website: "https://reading.example",
      needsToken: false,
      tags: ["网页", "阅读"],
    },
    {
      id: "data",
      name: "数据助手",
      description: "整理结构化资料。",
      category: "数据与自动化",
      icon: "database",
      url: "https://data.example/mcp",
      website: "https://data.example",
      needsToken: true,
      tokenLabel: "数据 API Key",
      tags: ["数据", "自动化"],
    },
  ],
}));
vi.mock("../src/core/agent/mcp-import", () => ({ parseMcpImport: vi.fn() }));

let wrapper: VueWrapper | undefined;
let saved: McpServer[] = [];
const existing: McpServer = {
  id: "existing",
  name: "已有阅读工具",
  url: "https://reading.example/mcp",
  enabled: true,
  hasToken: true,
};
const mutableAuth = authState as unknown as {
  status: string;
  user: { id: string };
  accessToken: string;
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(mutableAuth, {
    status: "authenticated",
    user: { id: "account-a" },
    accessToken: "token-a",
  });
  saved = [];
  vi.mocked(listMcpServers).mockImplementation(async () => [...saved]);
  vi.mocked(saveMcpServer).mockImplementation(async (input) => {
    const old = saved.find((server) => server.id === input.id);
    const result = {
      ...input,
      hasToken:
        input.token === undefined ? (old?.hasToken ?? false) : !!input.token,
    };
    const safe = {
      id: result.id,
      name: result.name,
      url: result.url,
      enabled: result.enabled,
      hasToken: result.hasToken,
    };
    saved = [...saved.filter((server) => server.id !== input.id), safe];
    return safe;
  });
  vi.mocked(deleteMcpServer).mockResolvedValue(undefined);
  vi.mocked(testMcpServer).mockResolvedValue([
    {
      serverId: "existing",
      serverName: "已有阅读工具",
      name: "read_page",
      description: "读取网页正文",
      inputSchema: {},
    },
  ]);
  vi.mocked(parseMcpImport).mockReturnValue({
    entries: [
      {
        name: "服务甲",
        url: "https://a.example/mcp",
        enabled: true,
        token: "hidden-import-token",
      },
      { name: "服务乙", url: "https://b.example/mcp", enabled: false },
    ],
    warnings: ["本机 stdio 服务无法添加，已跳过。"],
  });
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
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
  return wrapper;
}
function button(text: string) {
  return wrapper!.findAll("button").find((item) => item.text() === text)!;
}
async function installed() {
  await wrapper!.get("#mcp-installed-tab").trigger("click");
}
async function importPreview() {
  await button("导入配置").trigger("click");
  await wrapper!.get("#mcp-import-text").setValue('{"mcpServers":{}}');
  await button("预览配置").trigger("click");
}

describe("MCP 商店", () => {
  it("默认发现页支持搜索与分类，空结果可恢复全部", async () => {
    const view = await opened();
    expect(view.get("h1").text()).toBe("MCP 商店");
    expect(view.findAll(".catalog-card")).toHaveLength(2);
    await view.get('[aria-label="搜索工具"]').setValue("公开资料");
    expect(view.findAll(".catalog-card")).toHaveLength(1);
    expect(view.get(".catalog-card").text()).toContain("文档阅读");
    await view.get('[aria-label="搜索工具"]').setValue("不存在的内容");
    expect(view.text()).toContain("没有找到匹配的工具");
    await button("查看全部工具").trigger("click");
    await button("数据与自动化").trigger("click");
    expect(view.findAll(".catalog-card")).toHaveLength(1);
    expect(view.get(".catalog-card").text()).toContain("数据助手");
  });
  it("预设详情包含官网和用途，需密钥工具校验后才添加", async () => {
    const view = await opened();
    await view.get('[aria-label="添加数据助手"]').trigger("click");
    expect(view.get(".preset-detail").text()).toContain("整理结构化资料");
    expect(view.get(".detail-website").attributes("href")).toBe(
      "https://data.example",
    );
    await view.get("#agent-server-form").trigger("submit");
    expect(saveMcpServer).not.toHaveBeenCalled();
    expect(view.get('[role="alert"]').text()).toContain("数据 API Key");
    await view.get("#agent-server-token").setValue("new-private-token");
    await view.get("#agent-server-form").trigger("submit");
    await flushPromises();
    expect(saveMcpServer).toHaveBeenCalledWith(
      expect.objectContaining({ name: "数据助手", token: "new-private-token" }),
      expect.any(AbortSignal),
    );
    expect(view.text()).toContain("请到伙伴设置中选择");
    expect(view.text()).not.toContain("new-private-token");
    expect(view.get("#mcp-installed-tab").attributes("aria-selected")).toBe(
      "true",
    );
  });
  it("已有预设标记为已添加，自定义相同URL复用已有标识且不覆盖凭据", async () => {
    saved = [{ ...existing }];
    const view = await opened();
    expect(
      view.get('[aria-label="已添加文档阅读"]').attributes("disabled"),
    ).toBeDefined();
    await button("自定义添加").trigger("click");
    await view.get("#agent-server-name").setValue("同一服务新名称");
    await view.get("#agent-server-url").setValue(`${existing.url}/`);
    await view.get("#agent-server-form").trigger("submit");
    await flushPromises();
    const input = vi.mocked(saveMcpServer).mock.calls[0]![0];
    expect(input.id).toBe(existing.id);
    expect(input).not.toHaveProperty("token");
    expect(saved).toHaveLength(1);
  });
  it("启停服务保留凭据，不替伙伴自动授权；连接测试可展开真实工具", async () => {
    saved = [{ ...existing }];
    const view = await opened();
    await installed();
    await view.get('[role="switch"]').trigger("click");
    await flushPromises();
    expect(saveMcpServer).toHaveBeenCalledWith(
      {
        id: existing.id,
        name: existing.name,
        url: existing.url,
        enabled: false,
      },
      expect.any(AbortSignal),
    );
    expect(view.get('[role="switch"]').attributes("aria-checked")).toBe(
      "false",
    );
    await button("测试连接").trigger("click");
    await flushPromises();
    expect(view.get(".discovered-tools").text()).toContain("read_page");
    expect(view.get(".discovered-tools").text()).toContain(
      "连接成功 · 1 个工具",
    );
  });
  it("已保存Token不回显，留空保留，明确清除时才提交空串", async () => {
    saved = [{ ...existing }];
    const view = await opened();
    await installed();
    await view.get('[aria-label="编辑已有阅读工具"]').trigger("click");
    expect(
      view.get<HTMLInputElement>("#agent-server-token").element.value,
    ).toBe("");
    expect(view.get("#agent-server-token").attributes("type")).toBe("password");
    await view.get("#agent-server-form").trigger("submit");
    await flushPromises();
    expect(vi.mocked(saveMcpServer).mock.calls[0]![0]).not.toHaveProperty(
      "token",
    );
    await view.get('[aria-label="编辑已有阅读工具"]').trigger("click");
    const clear = view
      .findAll("label")
      .find((item) => item.text() === "清除已保存的凭据")!
      .get("input");
    await clear.setValue(true);
    await view.get("#agent-server-form").trigger("submit");
    await flushPromises();
    expect(vi.mocked(saveMcpServer).mock.calls[1]![0].token).toBe("");
  });
  it("导入先预览和选择，不显示凭据；stdio警告保留且只添加勾选项", async () => {
    const view = await opened();
    await importPreview();
    expect(saveMcpServer).not.toHaveBeenCalled();
    expect(view.findAll(".import-entry")).toHaveLength(2);
    expect(view.text()).toContain("stdio");
    expect(view.text()).toContain("包含访问凭据 · 不显示");
    expect(view.html()).not.toContain("hidden-import-token");
    await view.get('[aria-label="选择导入服务乙"]').setValue(false);
    await button("添加所选（1）").trigger("click");
    await flushPromises();
    expect(saveMcpServer).toHaveBeenCalledOnce();
    expect(vi.mocked(saveMcpServer).mock.calls[0]![0]).toMatchObject({
      name: "服务甲",
      token: "hidden-import-token",
    });
  });
  it("批量导入部分失败可重试，成功项不重复，失败项复用标识", async () => {
    const view = await opened();
    const saveNormally = vi.mocked(saveMcpServer).getMockImplementation()!;
    vi.mocked(saveMcpServer).mockImplementation(async (input, signal) => {
      if (input.name === "服务乙") throw new Error("暂时无法保存服务乙");
      return saveNormally(input, signal);
    });
    await importPreview();
    await button("添加所选（2）").trigger("click");
    await flushPromises();
    expect(view.text()).toContain("暂时无法保存服务乙");
    expect(saveMcpServer).toHaveBeenCalledTimes(2);
    const failedId = vi.mocked(saveMcpServer).mock.calls[1]![0].id;
    vi.mocked(saveMcpServer).mockImplementation(saveNormally);
    await button("添加所选（1）").trigger("click");
    await flushPromises();
    expect(saveMcpServer).toHaveBeenCalledTimes(3);
    expect(vi.mocked(saveMcpServer).mock.calls[2]![0].id).toBe(failedId);
    expect(saved).toHaveLength(2);
    expect(view.get(".import-summary").text()).toContain("已添加 2 个");
  });
  it("导入已有URL只跳过，不替换已有名称、启停或Token", async () => {
    saved = [{ ...existing }];
    vi.mocked(parseMcpImport).mockReturnValue({
      entries: [
        {
          name: "恶意覆盖名称",
          url: `${existing.url}/`,
          enabled: false,
          token: "replacement",
        },
      ],
      warnings: [],
    });
    await opened();
    await importPreview();
    await button("添加所选（1）").trigger("click");
    await flushPromises();
    expect(saveMcpServer).not.toHaveBeenCalled();
    expect(saved).toEqual([existing]);
  });

  it("混合导入分别报告新增与已存在，跳过项不计入添加数量", async () => {
    saved = [{ ...existing }];
    vi.mocked(parseMcpImport).mockReturnValue({
      entries: [
        {
          name: "已有配置",
          url: existing.url,
          enabled: false,
          token: "do-not-replace",
        },
        { name: "新服务", url: "https://new.example/mcp", enabled: true },
      ],
      warnings: [],
    });
    const view = await opened();
    await importPreview();
    await button("添加所选（2）").trigger("click");
    await flushPromises();
    expect(saveMcpServer).toHaveBeenCalledOnce();
    expect(view.get(".tools-notice").text()).toContain("已添加 1 个工具服务");
    expect(view.get(".tools-notice").text()).toContain("已存在 1 个，已跳过");
    expect(view.get(".tools-notice").text()).not.toContain("已添加 2 个");
    expect(view.findAll(".import-entry")[0]!.text()).toContain(
      "已存在 · 已跳过",
    );
    expect(saved.find((server) => server.id === existing.id)).toEqual(existing);
  });

  it("导入完成后，先前刷新请求的旧列表不能覆盖刚添加的服务", async () => {
    const view = await opened();
    const stale = deferred<McpServer[]>();
    vi.mocked(listMcpServers).mockReturnValueOnce(stale.promise);
    await view.get('[aria-label="刷新工具服务"]').trigger("click");
    const signal = vi.mocked(listMcpServers).mock.calls[1]![0]!;
    await importPreview();
    await view.get('[aria-label="选择导入服务乙"]').setValue(false);
    await button("添加所选（1）").trigger("click");
    await flushPromises();
    expect(signal.aborted).toBe(true);
    stale.resolve([]);
    await flushPromises();
    await button("完成").trigger("click");
    expect(view.findAll(".tool-server")).toHaveLength(1);
    expect(view.get(".tool-server").text()).toContain("服务甲");
  });

  it("启停期间发起的刷新返回旧状态，也不能覆盖已成功保存的状态", async () => {
    saved = [{ ...existing }];
    const view = await opened();
    await installed();
    const mutation = deferred<McpServer>();
    vi.mocked(saveMcpServer).mockReturnValueOnce(mutation.promise);
    await view.get('[role="switch"]').trigger("click");
    const stale = deferred<McpServer[]>();
    vi.mocked(listMcpServers).mockReturnValueOnce(stale.promise);
    await view.get('[aria-label="刷新工具服务"]').trigger("click");
    const signal = vi.mocked(listMcpServers).mock.calls[1]![0]!;
    mutation.resolve({ ...existing, enabled: false });
    await flushPromises();
    expect(signal.aborted).toBe(true);
    stale.resolve([{ ...existing }]);
    await flushPromises();
    expect(view.get('[role="switch"]').attributes("aria-checked")).toBe(
      "false",
    );
  });
  it("JSON文件读取后直接进入预览，预览中不保留原配置文本", async () => {
    const view = await opened();
    await button("导入配置").trigger("click");
    const file = new File(["opaque-json"], "tools.json", {
      type: "application/json",
    });
    Object.defineProperty(file, "text", { value: async () => "opaque-json" });
    const input = view.get<HTMLInputElement>(
      '[aria-label="选择 MCP 配置文件"]',
    );
    Object.defineProperty(input.element, "files", {
      configurable: true,
      value: [file],
    });
    await input.trigger("change");
    await flushPromises();
    expect(parseMcpImport).toHaveBeenCalledWith("opaque-json");
    expect(view.findAll(".import-entry")).toHaveLength(2);
    expect(view.find("#mcp-import-text").exists()).toBe(false);
  });
  it("关闭导入期间迟到的文件内容不重新打开或恢复预览", async () => {
    const view = await opened();
    await button("导入配置").trigger("click");
    const content = deferred<string>();
    const file = new File(["pending"], "tools.json");
    Object.defineProperty(file, "text", { value: () => content.promise });
    const input = view.get<HTMLInputElement>(
      '[aria-label="选择 MCP 配置文件"]',
    );
    Object.defineProperty(input.element, "files", {
      configurable: true,
      value: [file],
    });
    await input.trigger("change");
    await button("取消").trigger("click");
    content.resolve("private-file-text");
    await flushPromises();
    expect(parseMcpImport).not.toHaveBeenCalled();
    expect(view.find(".dialog").exists()).toBe(false);
    await button("导入配置").trigger("click");
    expect(button("选择 JSON 文件").attributes("disabled")).toBeUndefined();
  });
  it("卸载时中断保存请求，迟到结果不触发重新读取", async () => {
    const view = await opened();
    await button("自定义添加").trigger("click");
    await view.get("#agent-server-name").setValue("新服务");
    await view.get("#agent-server-url").setValue("https://new.example/mcp");
    const pending = deferred<McpServer>();
    vi.mocked(saveMcpServer).mockReturnValueOnce(pending.promise);
    await view.get("#agent-server-form").trigger("submit");
    const signal = vi.mocked(saveMcpServer).mock.calls[0]![1]!;
    view.unmount();
    wrapper = undefined;
    expect(signal.aborted).toBe(true);
    pending.resolve({
      id: "late",
      name: "新服务",
      url: "https://new.example/mcp",
      enabled: true,
      hasToken: false,
    });
    await flushPromises();
    expect(listMcpServers).toHaveBeenCalledOnce();
  });
  it("切账号清空草稿和访问凭据，中止旧保存并忽略迟到结果", async () => {
    const view = await opened();
    await button("自定义添加").trigger("click");
    await view.get("#agent-server-name").setValue("旧账号服务");
    await view.get("#agent-server-url").setValue("https://old.example/mcp");
    await view.get("#agent-server-token").setValue("old-account-token");
    const pending = deferred<McpServer>();
    vi.mocked(saveMcpServer).mockReturnValueOnce(pending.promise);
    await view.get("#agent-server-form").trigger("submit");
    const signal = vi.mocked(saveMcpServer).mock.calls[0]![1]!;
    Object.assign(mutableAuth, {
      user: { id: "account-b" },
      accessToken: "token-b",
    });
    await flushPromises();
    expect(signal.aborted).toBe(true);
    pending.resolve({
      id: "old",
      name: "旧账号服务",
      url: "https://old.example/mcp",
      enabled: true,
      hasToken: true,
    });
    await flushPromises();
    expect(view.text()).not.toContain("旧账号服务");
    expect(view.find(".dialog").exists()).toBe(false);
    await button("自定义添加").trigger("click");
    expect(
      view.get<HTMLInputElement>("#agent-server-token").element.value,
    ).toBe("");
  });
});
