import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import ConnectionsView from "../src/views/connections/ConnectionsView.vue";
import { db } from "../src/data/db";
import { credentials } from "../src/core/security/credentials";
import { useWorkspaceStore } from "../src/stores/workspace";
import type { AiConnection, ProviderHealth } from "../src/data/models";
import * as privateVault from "../src/core/account/private-vault";

const keyRiskDialog = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("element-plus", () => ({
  ElMessageBox: { confirm: keyRiskDialog.confirm },
}));
const account = vi.hoisted(() => ({
  state: {
    status: "anonymous",
    accessToken: null as string | null,
    user: null as { id: string } | null,
  },
}));
vi.mock("../src/core/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/core/auth/session")>()),
  // Keep account activation explicit while testing the editor's pending dialog.
  authState: account.state,
}));

const modelsApi = vi.hoisted(() => ({
  list: vi.fn(
    async (
      _connection: AiConnection,
      _options: { key?: string; signal: AbortSignal },
    ): Promise<string[]> => [],
  ),
}));
vi.mock("../src/core/network/models", () => ({
  listConnectionModels: modelsApi.list,
}));
const healthApi = vi.hoisted(() => ({
  test: vi.fn<
    (connection: AiConnection, signal: AbortSignal) => Promise<ProviderHealth>
  >(),
}));
vi.mock("../src/data/providers", () => ({
  getProvider: () => ({ testConnection: healthApi.test }),
}));

let wrapper: VueWrapper | undefined;
beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  vi.clearAllMocks();
  account.state.status = "anonymous";
  account.state.accessToken = null;
  account.state.user = null;
  keyRiskDialog.confirm.mockReset().mockResolvedValue("confirm");
  healthApi.test.mockReset().mockResolvedValue({
    ok: true,
    models: ["saved-model"],
    latencyMs: 12,
    message: "连接成功，模型已返回响应。",
  });
  modelsApi.list.mockResolvedValue(["account-model-a", "account-model-b"]);
  await db.open();
  await credentials.clear();
  await db.delete();
  await db.open();
  localStorage.clear();
  setActivePinia(createPinia());
  await useWorkspaceStore().init();
});

afterEach(async () => {
  wrapper?.unmount();
  wrapper = undefined;
  await credentials.clear();
  await db.delete();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openConnection() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      "/settings/connections",
      "/settings/personas",
      "/settings/data",
      "/chats",
    ].map((path) => ({ path, component: { template: "<div />" } })),
  });
  await router.push("/settings/connections");
  await router.isReady();
  wrapper = mount(ConnectionsView, {
    global: {
      plugins: [router],
      stubs: {
        ApiConfigurationTutorial: true,
        AppDialog: {
          props: ["title"],
          template:
            "<section><h2>{{ title }}</h2><slot /><slot name='footer' /></section>",
        },
      },
    },
  });
  await wrapper.get(".page-heading .btn.primary").trigger("click");
  await flushPromises();
  return wrapper;
}

async function configureDoubao(view: VueWrapper) {
  await view
    .findAll(".provider-preset")
    .find((button) => button.get("strong").text() === "豆包")!
    .trigger("click");
}

async function saveReadyConnection(view: VueWrapper) {
  await view.get("#connection-name").setValue("已保存连接");
  await view.get("#connection-key").setValue("health-test-fixture-key");
  await view.get("#connection-model").setValue("saved-model");
  await view.get("#connection-form").trigger("submit");
  await vi.waitFor(() =>
    expect(useWorkspaceStore().connections).toHaveLength(1),
  );
  return useWorkspaceStore().connections[0]!;
}

function testConnectionButton(view: VueWrapper) {
  return view
    .findAll(".connection-actions button")
    .find((button) => button.text() === "测试连接")!;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe("连接模型选择及持久 Key", () => {
  it("连接列表合并标题和添加入口，保留计数", async () => {
    const view = await openConnection();
    expect(view.findAll(".page-heading")).toHaveLength(1);
    expect(view.get(".page-heading h1").text()).toContain("AI 连接");
    expect(view.get(".page-heading .badge").text()).toBe("0");
    expect(view.get(".page-heading button").text()).toBe("添加连接");
    expect(view.text()).not.toContain("我的连接");
    expect(view.find(".page-subtitle").exists()).toBe(false);
    expect(view.find("#connection-form").exists()).toBe(true);
  });
  it("填写新 Key 后先展示安全提醒，明确确认前不保存本机凭据", async () => {
    const pending = deferred<string>();
    keyRiskDialog.confirm.mockImplementationOnce(() => pending.promise);
    const save = vi.spyOn(privateVault, "saveCloudConnection");
    const view = await openConnection();
    await view.get("#connection-key").setValue("risk-test-fixture-key");
    await view.get("#connection-form").trigger("submit");

    expect(keyRiskDialog.confirm).toHaveBeenCalledOnce();
    const [message, title, options] = keyRiskDialog.confirm.mock.calls[0]!;
    expect(title).toBe("API Key 安全提醒");
    expect(message).toContain("加密");
    expect(message).toContain("泄露");
    expect(message).toContain("额度");
    expect(message).toContain("定期");
    expect(message).toContain("撤销");
    expect(message).toContain("重新生成");
    expect(message).not.toContain("risk-test-fixture-key");
    expect(options).toMatchObject({
      confirmButtonText: "已了解，保存到本机",
      cancelButtonText: "返回修改",
      closeOnClickModal: false,
      autofocus: false,
    });
    expect(save).not.toHaveBeenCalled();
    expect(await db.ai_connections.count()).toBe(0);
    expect(await db.credentials.count()).toBe(0);

    pending.resolve("confirm");
    await vi.waitFor(() =>
      expect(useWorkspaceStore().connections).toHaveLength(1),
    );
    expect(save).toHaveBeenCalledOnce();
    expect(credentials.get(useWorkspaceStore().connections[0]!.apiKeyRef)).toBe(
      "risk-test-fixture-key",
    );
  });

  it("已登录时明确提示自家服务器保存风险，确认后仍按原流程同步", async () => {
    const pending = deferred<string>();
    keyRiskDialog.confirm.mockImplementationOnce(() => pending.promise);
    const save = vi
      .spyOn(privateVault, "saveCloudConnection")
      .mockResolvedValue(undefined);
    Object.assign(account.state, {
      status: "authenticated",
      accessToken: "risk-test-account-token",
      user: { id: "risk-test-account" },
    });
    const view = await openConnection();
    await view.get("#connection-key").setValue("cloud-risk-fixture-key");
    await view.get("#connection-form").trigger("submit");
    const [message, , options] = keyRiskDialog.confirm.mock.calls[0]!;
    expect(message).toContain("服务器");
    expect(message).toContain("攻击");
    expect(message).toContain("费用");
    expect(message).not.toContain("cloud-risk-fixture-key");
    expect(options).toMatchObject({
      confirmButtonText: "同意保存并同步",
      cancelButtonText: "返回修改",
    });
    expect(save).not.toHaveBeenCalled();
    pending.resolve("confirm");
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ providerType: "openai" }),
      "cloud-risk-fixture-key",
    );
  });

  it.each(["cancel", "close"])(
    "安全提示 %s 后不保存或同步，保留填写内容供修改",
    async (action) => {
      keyRiskDialog.confirm.mockRejectedValueOnce(action);
      const save = vi.spyOn(privateVault, "saveCloudConnection");
      const view = await openConnection();
      await view.get("#connection-key").setValue("cancel-risk-fixture-key");
      await view.get("#connection-form").trigger("submit");
      await flushPromises();
      expect(save).not.toHaveBeenCalled();
      expect(await db.ai_connections.count()).toBe(0);
      expect(await db.credentials.count()).toBe(0);
      expect(view.get<HTMLInputElement>("#connection-key").element.value).toBe(
        "cancel-risk-fixture-key",
      );
      expect(view.find("#connection-form").exists()).toBe(true);
    },
  );

  it("编辑时留空沿用已存 Key 不重复提示，重新填写才再次确认", async () => {
    const view = await openConnection();
    const saved = await saveReadyConnection(view);
    expect(keyRiskDialog.confirm).toHaveBeenCalledOnce();
    keyRiskDialog.confirm.mockClear();
    await view.get('[aria-label="编辑连接"]').trigger("click");
    await view.get("#connection-name").setValue("只改名称");
    await view.get("#connection-form").trigger("submit");
    await vi.waitFor(() =>
      expect(useWorkspaceStore().connections[0]?.displayName).toBe("只改名称"),
    );
    expect(keyRiskDialog.confirm).not.toHaveBeenCalled();
    expect(credentials.get(saved.apiKeyRef)).toBe("health-test-fixture-key");

    await view.get('[aria-label="编辑连接"]').trigger("click");
    await view.get("#connection-key").setValue("rotated-risk-fixture-key");
    await view.get("#connection-form").trigger("submit");
    await vi.waitFor(() =>
      expect(credentials.get(saved.apiKeyRef)).toBe("rotated-risk-fixture-key"),
    );
    expect(keyRiskDialog.confirm).toHaveBeenCalledOnce();
  });

  it.each([
    ["Key", "#connection-key", "replacement-risk-fixture-key"],
    ["模型", "#connection-model", "replacement-model"],
    ["地址", "#connection-url", "https://replacement.example.test/v1"],
  ])("确认期间%s变化不会使用过期同意保存", async (_name, selector, value) => {
    const pending = deferred<string>();
    keyRiskDialog.confirm.mockImplementationOnce(() => pending.promise);
    const save = vi.spyOn(privateVault, "saveCloudConnection");
    const view = await openConnection();
    await view.get("#connection-key").setValue("pending-risk-fixture-key");
    await view.get("#connection-form").trigger("submit");
    await view.get(selector).setValue(value);
    pending.resolve("confirm");
    await flushPromises();
    expect(save).not.toHaveBeenCalled();
    expect(await db.ai_connections.count()).toBe(0);
    expect(await db.credentials.count()).toBe(0);
    expect(view.find("#connection-form").exists()).toBe(true);
  });

  it.each(["account", "token", "status"])(
    "确认期间 %s 变化不会将旧 Key 保存到新的账号状态",
    async (changed) => {
      const pending = deferred<string>();
      keyRiskDialog.confirm.mockImplementationOnce(() => pending.promise);
      const save = vi
        .spyOn(privateVault, "saveCloudConnection")
        .mockResolvedValue(undefined);
      Object.assign(account.state, {
        status: "authenticated",
        accessToken: "pending-risk-account-token",
        user: { id: "pending-risk-account" },
      });
      const view = await openConnection();
      await view.get("#connection-key").setValue("pending-risk-fixture-key");
      await view.get("#connection-form").trigger("submit");
      if (changed === "account")
        account.state.user = { id: "new-risk-account" };
      if (changed === "token") account.state.accessToken = "new-risk-token";
      if (changed === "status") account.state.status = "anonymous";
      pending.resolve("confirm");
      await flushPromises();
      expect(save).not.toHaveBeenCalled();
      expect(await db.ai_connections.count()).toBe(0);
      expect(await db.credentials.count()).toBe(0);
    },
  );

  it("编辑器卸载后，迟到的风险确认不会保存 Key", async () => {
    const pending = deferred<string>();
    keyRiskDialog.confirm.mockImplementationOnce(() => pending.promise);
    const save = vi.spyOn(privateVault, "saveCloudConnection");
    const view = await openConnection();
    await view.get("#connection-key").setValue("unmounted-risk-fixture-key");
    await view.get("#connection-form").trigger("submit");
    view.unmount();
    wrapper = undefined;
    pending.resolve("confirm");
    await flushPromises();
    expect(save).not.toHaveBeenCalled();
    expect(await db.ai_connections.count()).toBe(0);
    expect(await db.credentials.count()).toBe(0);
  });

  it("服务选择自动配置地址和模型，保留用户自定义的连接名称", async () => {
    const view = await openConnection();
    expect(
      view.get<HTMLDetailsElement>(".connection-options").element.open,
    ).toBe(false);
    await view.get("#connection-service").setValue("doubao");
    expect(view.get<HTMLInputElement>("#connection-name").element.value).toBe(
      "豆包",
    );
    expect(view.get<HTMLInputElement>("#connection-url").element.value).toBe(
      "https://ark.cn-beijing.volces.com/api/v3",
    );
    await view.get("#connection-name").setValue("工作连接");
    await view.get("#connection-service").setValue("anthropic");
    expect(view.get<HTMLInputElement>("#connection-name").element.value).toBe(
      "工作连接",
    );
    expect(view.get<HTMLInputElement>("#connection-model").element.value).toBe(
      "claude-sonnet-4-5",
    );
    expect(
      view.get<HTMLSelectElement>("#connection-provider").element.value,
    ).toBe("anthropic");
  });

  it("自定义服务展开地址设置，折叠中的无效字段会重新展开", async () => {
    const view = await openConnection();
    await view.get("#connection-service").setValue("custom");
    const options = view.get<HTMLDetailsElement>(".connection-options");
    expect(options.element.open).toBe(true);
    options.element.open = false;
    await options.trigger("toggle");
    await view.get("#connection-url").setValue("");
    await view.get("#connection-url").trigger("invalid");
    expect(options.element.open).toBe(true);
    expect(
      view.get<HTMLInputElement>("#connection-url").attributes("required"),
    ).toBeDefined();
  });

  it("新建连接及全部服务预设默认启用图片理解", async () => {
    const view = await openConnection();
    expect(
      view.get<HTMLInputElement>("#connection-images").element.checked,
    ).toBe(true);
    const buttons = view.findAll(".provider-preset");
    expect(buttons.length).toBeGreaterThanOrEqual(9);
    for (const button of buttons) {
      await view.get("#connection-images").setValue(false);
      await button.trigger("click");
      expect(
        view.get<HTMLInputElement>("#connection-images").element.checked,
      ).toBe(true);
    }
    expect(view.text()).toContain("发送图片给所选服务。");
  });

  it("手动关闭图片理解后保存再编辑仍保持关闭", async () => {
    const view = await openConnection();
    await view.get("#connection-images").setValue(false);
    const saved = await saveReadyConnection(view);
    expect(saved.supportsImages).toBe(false);
    await view.get('[aria-label="编辑连接"]').trigger("click");
    expect(
      view.get<HTMLInputElement>("#connection-images").element.checked,
    ).toBe(false);
  });

  it("编辑缺失图片开关字段的旧连接仍显示为开启", async () => {
    const view = await openConnection();
    const saved = await saveReadyConnection(view);
    delete saved.supportsImages;
    await view.get('[aria-label="编辑连接"]').trigger("click");
    expect(
      view.get<HTMLInputElement>("#connection-images").element.checked,
    ).toBe(true);
  });

  it("新建Kimi连接推荐当前默认模型", async () => {
    const view = await openConnection();
    await view
      .findAll(".provider-preset")
      .find((button) => button.get("strong").text() === "Kimi")!
      .trigger("click");
    expect(view.get<HTMLInputElement>("#connection-url").element.value).toBe(
      "https://api.moonshot.cn/v1",
    );
    expect(view.get<HTMLInputElement>("#connection-model").element.value).toBe(
      "kimi-k2.6",
    );
    expect(
      view.find("#connection-form .connection-model-warning").exists(),
    ).toBe(false);
  });

  it.each(["api.moonshot.cn", "api.moonshot.ai"])(
    "%s旧Kimi模型显示退役提示，明确选择默认模型才修改保存配置",
    async (host) => {
      const view = await openConnection();
      await view.get("#connection-name").setValue("已存Kimi");
      await view.get("#connection-url").setValue(`https://${host}/v1`);
      await view.get("#connection-model").setValue("kimi-k2.5");
      await view.get("#connection-key").setValue("saved-kimi-fixture-key");
      await view.get("#connection-form").trigger("submit");
      await vi.waitFor(() =>
        expect(useWorkspaceStore().connections).toHaveLength(1),
      );
      const saved = useWorkspaceStore().connections[0]!;
      expect(saved.defaultModel).toBe("kimi-k2.5");
      expect(
        view.get(".connection-card .connection-model-warning").text(),
      ).toContain("2026 年 8 月 31 日退役");
      await view.get('[aria-label="编辑连接"]').trigger("click");
      expect(
        view.get<HTMLInputElement>("#connection-model").element.value,
      ).toBe("kimi-k2.5");
      expect(
        view.get("#connection-form .connection-model-warning").text(),
      ).toContain("已保存配置不会自动修改");
      expect(useWorkspaceStore().connections[0]?.defaultModel).toBe(
        "kimi-k2.5",
      );
      await view
        .findAll(".model-recommendation button")
        .find((button) => button.text() === "使用默认模型")!
        .trigger("click");
      expect(
        view.get<HTMLInputElement>("#connection-model").element.value,
      ).toBe("kimi-k2.6");
      expect(
        view.find("#connection-form .connection-model-warning").exists(),
      ).toBe(false);
      expect(useWorkspaceStore().connections[0]?.defaultModel).toBe(
        "kimi-k2.5",
      );
      await view.get("#connection-form").trigger("submit");
      await vi.waitFor(() =>
        expect(useWorkspaceStore().connections[0]?.defaultModel).toBe(
          "kimi-k2.6",
        ),
      );
      expect(
        view.find(".connection-card .connection-model-warning").exists(),
      ).toBe(false);
      expect(credentials.get(saved.apiKeyRef)).toBe("saved-kimi-fixture-key");
    },
  );

  it.each([
    ["模型", "#connection-model", "changed-model"],
    ["地址", "#connection-url", "https://changed.example.test/v1"],
    ["Key", "#connection-key", "changed-fixture-key"],
  ])(
    "修改%s立即清除旧成功结果，保存后也不冒报连接成功",
    async (_name, selector, value) => {
      const view = await openConnection();
      await saveReadyConnection(view);
      await testConnectionButton(view).trigger("click");
      await flushPromises();
      expect(view.get('.connection-actions [role="status"]').text()).toContain(
        "连接成功",
      );
      await view.get('[aria-label="编辑连接"]').trigger("click");
      await view.get(selector).setValue(value);
      expect(view.find('.connection-actions [role="status"]').exists()).toBe(
        false,
      );
      await view.get("#connection-form").trigger("submit");
      await flushPromises();
      expect(view.find('.connection-actions [role="status"]').exists()).toBe(
        false,
      );
      expect(healthApi.test).toHaveBeenCalledOnce();
    },
  );

  it.each(["success", "failure"] as const)(
    "保存新配置取消旧探测，旧%s不能回写或清除新探测状态",
    async (oldOutcome) => {
      const view = await openConnection();
      const saved = await saveReadyConnection(view);
      const oldProbe = deferred<ProviderHealth>();
      const newProbe = deferred<ProviderHealth>();
      healthApi.test
        .mockImplementationOnce(() => oldProbe.promise)
        .mockImplementationOnce(() => newProbe.promise);
      await testConnectionButton(view).trigger("click");
      const oldSignal = healthApi.test.mock.calls[0]![1];
      expect(oldSignal.aborted).toBe(false);
      await view.get('[aria-label="编辑连接"]').trigger("click");
      await view.get("#connection-model").setValue("new-model");
      expect(oldSignal.aborted).toBe(true);
      await view.get("#connection-form").trigger("submit");
      await vi.waitFor(() =>
        expect(useWorkspaceStore().connections[0]?.defaultModel).toBe(
          "new-model",
        ),
      );
      await testConnectionButton(view).trigger("click");
      const newSignal = healthApi.test.mock.calls[1]![1];
      expect(healthApi.test.mock.calls[1]![0]).toMatchObject({
        id: saved.id,
        defaultModel: "new-model",
      });
      if (oldOutcome === "success")
        oldProbe.resolve({
          ok: true,
          models: ["saved-model"],
          latencyMs: 1,
          message: "过期探测成功",
        });
      else oldProbe.reject(new Error("过期探测失败"));
      await flushPromises();
      expect(newSignal.aborted).toBe(false);
      expect(view.find('.connection-actions [role="status"]').exists()).toBe(
        false,
      );
      expect(view.get(".connection-actions button").text()).toBe("测试中…");
      expect(
        view.get(".connection-actions button").attributes("disabled"),
      ).toBeDefined();
      newProbe.resolve({
        ok: true,
        models: ["new-model"],
        latencyMs: 2,
        message: "新配置连接成功",
      });
      await flushPromises();
      expect(view.get('.connection-actions [role="status"]').text()).toContain(
        "新配置连接成功",
      );
      expect(testConnectionButton(view).attributes("disabled")).toBeUndefined();
    },
  );

  it("再次探测期间移除上次成功提示", async () => {
    const view = await openConnection();
    await saveReadyConnection(view);
    await testConnectionButton(view).trigger("click");
    await flushPromises();
    expect(view.get('.connection-actions [role="status"]').text()).toContain(
      "连接成功",
    );
    const pending = deferred<ProviderHealth>();
    healthApi.test.mockImplementationOnce(() => pending.promise);
    await testConnectionButton(view).trigger("click");
    expect(view.find('.connection-actions [role="status"]').exists()).toBe(
      false,
    );
    pending.resolve({
      ok: false,
      models: [],
      latencyMs: 3,
      message: "新探测未通过",
    });
    await flushPromises();
    expect(view.get('.connection-actions [role="status"]').text()).toContain(
      "新探测未通过",
    );
  });

  it("显示豆包及其他九家服务的快捷配置入口", async () => {
    const view = await openConnection();
    const names = view
      .findAll(".provider-preset strong")
      .map((name) => name.text());
    expect(names).toEqual([
      "豆包",
      "GLM · 智谱",
      "Kimi",
      "DeepSeek",
      "MiniMax",
      "Qwen · 通义千问",
      "OpenAI",
      "Anthropic",
      "Google Gemini",
      "Grok · xAI",
    ]);
  });

  it("Grok 快捷入口使用 xAI 兼容地址和模型，保存后允许保留自定义模型", async () => {
    const view = await openConnection();
    await view
      .findAll(".provider-preset")
      .find((button) => button.get("strong").text() === "Grok · xAI")!
      .trigger("click");
    expect(view.get<HTMLInputElement>("#connection-name").element.value).toBe(
      "Grok · xAI",
    );
    expect(
      view.get<HTMLSelectElement>("#connection-provider").element.value,
    ).toBe("openai");
    expect(view.get<HTMLInputElement>("#connection-url").element.value).toBe(
      "https://api.x.ai/v1",
    );
    expect(view.get<HTMLInputElement>("#connection-model").element.value).toBe(
      "grok-4.7",
    );
    expect(view.get(".service-help").attributes("href")).toBe(
      "https://console.x.ai/",
    );
    expect(modelsApi.list).not.toHaveBeenCalled();
    await view.get("#connection-key").setValue("grok-local-fixture-key");
    await view.get("#connection-model").setValue("grok-account-model");
    await view.get("#connection-form").trigger("submit");
    await vi.waitFor(() =>
      expect(useWorkspaceStore().connections[0]).toMatchObject({
        displayName: "Grok · xAI",
        providerType: "openai",
        baseUrl: "https://api.x.ai/v1",
        defaultModel: "grok-account-model",
      }),
    );
    await view.get('[aria-label="编辑连接"]').trigger("click");
    expect(view.get<HTMLInputElement>("#connection-model").element.value).toBe(
      "grok-account-model",
    );
  });

  it("豆包快捷入口预填完整地址和默认模型，未填 Key 也有可选项", async () => {
    const view = await openConnection();
    await configureDoubao(view);
    expect(view.get<HTMLInputElement>("#connection-name").element.value).toBe(
      "豆包",
    );
    expect(view.get<HTMLInputElement>("#connection-url").element.value).toBe(
      "https://ark.cn-beijing.volces.com/api/v3",
    );
    expect(view.get<HTMLInputElement>("#connection-model").element.value).toBe(
      "doubao-seed-2-1-pro-260915",
    );
    expect(
      view.get('[aria-label="从列表选择默认模型"]').element,
    ).toHaveProperty("value", "doubao-seed-2-1-pro-260915");
    expect(
      view
        .get('optgroup[label="服务预设（需开通）"] option')
        .attributes("value"),
    ).toBe("doubao-seed-2-1-pro-260915");
    expect(view.find(".model-help").exists()).toBe(false);
    expect(view.get(".service-help").attributes("href")).toBe(
      "https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey",
    );
    expect(modelsApi.list).not.toHaveBeenCalled();
  });

  it("可以从自定义豆包模型恢复完整默认模型，不强制覆盖手填值", async () => {
    const view = await openConnection();
    await configureDoubao(view);
    await view.get("#connection-model").setValue("ep-custom-endpoint");
    expect(view.get<HTMLInputElement>("#connection-model").element.value).toBe(
      "ep-custom-endpoint",
    );
    const restore = view
      .findAll(".model-recommendation button")
      .find((button) => button.text() === "使用默认模型")!;
    await restore.trigger("click");
    expect(view.get<HTMLInputElement>("#connection-model").element.value).toBe(
      "doubao-seed-2-1-pro-260915",
    );
    expect(view.find(".model-recommendation button").exists()).toBe(false);
  });

  it("重新编辑已保存的豆包接入点时保留自定义模型，可选择官方默认值", async () => {
    const view = await openConnection();
    await configureDoubao(view);
    await view.get("#connection-key").setValue("saved-doubao-fixture-key");
    await view.get("#connection-model").setValue("ep-my-saved-endpoint");
    await view.get("#connection-form").trigger("submit");
    await vi.waitFor(() =>
      expect(useWorkspaceStore().connections).toHaveLength(1),
    );
    const saved = useWorkspaceStore().connections[0]!;
    await view.get('[aria-label="编辑连接"]').trigger("click");
    expect(view.get<HTMLInputElement>("#connection-name").element.value).toBe(
      "豆包",
    );
    expect(view.get<HTMLInputElement>("#connection-url").element.value).toBe(
      "https://ark.cn-beijing.volces.com/api/v3",
    );
    expect(view.get<HTMLInputElement>("#connection-model").element.value).toBe(
      "ep-my-saved-endpoint",
    );
    expect(
      view
        .get('optgroup[label="当前填写 / 已保存"] option')
        .attributes("value"),
    ).toBe("ep-my-saved-endpoint");
    expect(
      view
        .get('optgroup[label="服务预设（需开通）"] option')
        .attributes("value"),
    ).toBe("doubao-seed-2-1-pro-260915");
    await view.get("#connection-name").setValue("我的方舟连接");
    await view.get("#connection-form").trigger("submit");
    await vi.waitFor(() =>
      expect(useWorkspaceStore().connections[0]?.displayName).toBe(
        "我的方舟连接",
      ),
    );
    expect(useWorkspaceStore().connections[0]).toMatchObject({
      id: saved.id,
      apiKeyRef: saved.apiKeyRef,
      defaultModel: "ep-my-saved-endpoint",
    });
    expect(credentials.get(saved.apiKeyRef)).toBe("saved-doubao-fixture-key");
  });

  it("豆包模型查询失败仍保留默认模型，并提示先开通模型", async () => {
    modelsApi.list.mockRejectedValueOnce(
      new Error("private provider response"),
    );
    const view = await openConnection();
    await configureDoubao(view);
    await view.get("#connection-key").setValue("doubao-fixture-key");
    await view.get(".model-tools button").trigger("click");
    await flushPromises();
    expect(view.text()).toContain("可手动填写模型");
    expect(view.text()).toContain("请先在火山方舟开通模型");
    expect(view.text()).not.toContain("private provider response");
    expect(view.get<HTMLInputElement>("#connection-model").element.value).toBe(
      "doubao-seed-2-1-pro-260915",
    );
  });

  it("手填模型不额外展开重复的下拉选择", async () => {
    const view = await openConnection();
    expect(view.find('[aria-label="锁定全部凭据"]').exists()).toBe(false);
    expect(view.find("#save-encrypted").exists()).toBe(false);
    expect(view.find("#encryption-passphrase").exists()).toBe(false);
    expect(
      view
        .get('[aria-label="从列表选择默认模型"]')
        .findAll("option")
        .map((option) => option.attributes("value")),
    ).toContain("gpt-4o-mini");
    expect(
      view.get<HTMLSelectElement>('[aria-label="从列表选择默认模型"]').element
        .style.display,
    ).toBe("none");
    await view.get("#connection-model").setValue("my-custom-endpoint");
    expect(
      view.get<HTMLSelectElement>('[aria-label="从列表选择默认模型"]').element
        .style.display,
    ).toBe("none");
    expect(view.get<HTMLInputElement>("#connection-model").element.value).toBe(
      "my-custom-endpoint",
    );
  });

  it("获取账户实际模型后可下拉选择，也可以覆盖为自定义 ID", async () => {
    const view = await openConnection();
    await view.get("#connection-key").setValue("model-list-secret");
    await view.get(".model-tools button").trigger("click");
    await flushPromises();
    const select = view.get('[aria-label="从列表选择默认模型"]');
    expect(
      select.findAll("option").map((option) => option.attributes("value")),
    ).toContain("account-model-b");
    await select.setValue("account-model-b");
    expect(view.get<HTMLInputElement>("#connection-model").element.value).toBe(
      "account-model-b",
    );
    expect(modelsApi.list).toHaveBeenCalledWith(
      expect.objectContaining({ providerType: "openai" }),
      expect.objectContaining({ key: "model-list-secret" }),
    );
    await view.get("#connection-model").setValue("custom-provider-id");
    expect(view.get<HTMLInputElement>("#connection-model").element.value).toBe(
      "custom-provider-id",
    );
  });

  it("模型获取失败不阻止手填保存，Key 自动加密持久化", async () => {
    modelsApi.list.mockRejectedValueOnce(new Error("private server error"));
    const view = await openConnection();
    await view.get("#connection-name").setValue("我的连接");
    await view.get("#connection-key").setValue("persisted-secret");
    await view.get("#connection-model").setValue("custom-only-model");
    await view.get(".model-tools button").trigger("click");
    await flushPromises();
    expect(view.text()).toContain("可手动填写模型");
    expect(view.text()).not.toContain("private server error");
    await view.get("#connection-form").trigger("submit");
    await vi.waitFor(() =>
      expect(useWorkspaceStore().connections).toHaveLength(1),
    );
    const saved = useWorkspaceStore().connections[0]!;
    expect(saved.defaultModel).toBe("custom-only-model");
    expect(credentials.get(saved.apiKeyRef)).toBe("persisted-secret");
    expect((await db.credentials.get(saved.apiKeyRef))?.algorithmVersion).toBe(
      2,
    );
    credentials.lock();
    await credentials.restore();
    expect(credentials.get(saved.apiKeyRef)).toBe("persisted-secret");
  });

  it("未填写 Key 时获取模型显示准确提示，仍可编辑模型", async () => {
    const view = await openConnection();
    await view.get(".model-tools button").trigger("click");
    expect(view.text()).toContain("请先填写 API Key");
    expect(modelsApi.list).not.toHaveBeenCalled();
    await view.get("#connection-model").setValue("manual-model");
    expect(view.get<HTMLInputElement>("#connection-model").element.value).toBe(
      "manual-model",
    );
  });
});
