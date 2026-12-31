import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { reactive } from "vue";
import ProactiveView from "../src/views/proactive/ProactiveView.vue";
import {
  loadProactivePolicies,
  proactiveState,
  saveProactivePolicy,
} from "../src/core/proactive";
import type { ProactivePolicy } from "../src/core/proactive/types";
import type { TaskNotificationStatus } from "../src/core/platform/notifications";
import type { Conversation, Persona } from "../src/data/models";
const session = vi.hoisted(() => ({
  user: { id: "proactive-test-account" },
  accessToken: "proactive-view-session",
}));
vi.mock("../src/core/auth/session", async (original) => ({
  ...(await original<typeof import("../src/core/auth/session")>()),
  authState: session,
}));

const workspace = vi.hoisted(() => ({
  conversations: [] as Conversation[],
  personas: [] as Persona[],
  createChat: vi.fn<(personaId: string) => Promise<Conversation>>(),
}));
const currentRoute = vi.hoisted(() => ({
  query: { conversation: "local-chat" } as Record<string, string>,
}));

const notifications = vi.hoisted(() => ({
  status: vi.fn<() => Promise<TaskNotificationStatus>>(),
  request: vi.fn<() => Promise<NotificationPermission | "unsupported">>(),
  settings: vi.fn<() => Promise<boolean>>(),
}));
vi.mock("../src/core/platform/notifications", () => ({
  getTaskNotificationStatus: notifications.status,
  requestSystemNotificationPermission: notifications.request,
  openTaskNotificationSettings: notifications.settings,
}));

vi.mock("vue-router", () => ({
  useRoute: () => currentRoute,
}));
vi.mock("../src/stores/workspace", () => ({
  useWorkspaceStore: () => workspace,
}));
vi.mock("../src/core/proactive", async () => {
  const { reactive } = await import("vue");
  return {
    proactiveState: reactive({ policies: [], nativeError: "" }),
    loadProactivePolicies: vi.fn(),
    saveProactivePolicy: vi.fn(),
    deleteProactivePolicy: vi.fn(),
    rollProactivePolicy: vi.fn(),
  };
});

let wrapper: VueWrapper | undefined;
function partner(id = "persona-a", name = "伙伴"): Persona {
  return {
    id,
    name,
    avatar: "星",
    description: "",
    systemPrompt: "",
    connectionId: "",
    model: "",
    temperature: 0.7,
    maxOutputTokens: 1000,
    memoryEnabled: true,
    createdAt: 1,
    updatedAt: 1,
  };
}
function chat(
  id = "local-chat",
  personaId = "persona-a",
  title = "本机伙伴会话",
): Conversation {
  return {
    id,
    kind: "private",
    personaId,
    title,
    createdAt: 1,
    lastMessageAt: 1,
  };
}
async function choosePartner(view: VueWrapper, name: string) {
  await view.get('[role="combobox"]').trigger("click");
  await view
    .findAll('[role="option"]')
    .find((option) => option.text() === name)!
    .trigger("click");
}
function policy(version = 1): ProactivePolicy {
  return {
    conversationId: "other-device-chat",
    personaId: "persona-a",
    conversationTitle: "云端伙伴会话",
    enabled: true,
    intervalMinutes: 30,
    probabilityPercent: 20,
    idleMinutes: 30,
    cooldownMinutes: 120,
    dailyLimit: 3,
    timezone: "Asia/Shanghai",
    quietStart: "23:00",
    quietEnd: "08:00",
    notificationsEnabled: true,
    version,
    nextCheckAt: 0,
    lastSentAt: 0,
    lastUserMessageAt: 0,
    lastRoll: null,
    lastOutcome: "not_idle",
    lastCheckedAt: 0,
    errorMessage: "",
    sentToday: 0,
    currentProbabilityPercent: 20,
    consecutiveMisses: 0,
    lastProbabilityPercent: 0,
  };
}
async function mounted() {
  wrapper = mount(ProactiveView, {
    global: { stubs: { RouterLink: true, AppDialog: true, UserAvatar: true } },
  });
  await flushPromises();
  return wrapper;
}
beforeEach(() => {
  vi.clearAllMocks();
  workspace.personas = [partner()];
  workspace.conversations = [chat()];
  currentRoute.query = { conversation: "local-chat" };
  workspace.createChat.mockImplementation(async (personaId) => {
    const created = chat(
      `created-${personaId}`,
      personaId,
      `与${workspace.personas.find((item) => item.id === personaId)!.name}的对话`,
    );
    workspace.conversations.push(created);
    return created;
  });
  session.accessToken = "proactive-view-session";
  notifications.status.mockResolvedValue({
    permission: "granted",
    headsUpEnabled: true,
  });
  notifications.request.mockResolvedValue("granted");
  notifications.settings.mockResolvedValue(true);
  proactiveState.policies = [policy()];
  proactiveState.nativeError = "";
  vi.mocked(loadProactivePolicies).mockImplementation(
    async () => proactiveState.policies,
  );
  vi.mocked(saveProactivePolicy).mockImplementation(
    async (id, config, version) => {
      const next = {
        ...policy(),
        ...config,
        conversationId: id,
        version: version + 1,
      };
      proactiveState.policies = [
        ...proactiveState.policies.filter(
          (item) => item.personaId !== config.personaId,
        ),
        next,
      ];
      return next;
    },
  );
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  session.accessToken = "";
});

describe("主动来信规则编辑", () => {
  it("后台登记失败时保留已保存规则并明确提示本机通知尚未就绪", async () => {
    const save = vi.mocked(saveProactivePolicy).getMockImplementation()!;
    vi.mocked(saveProactivePolicy).mockImplementationOnce(async (...args) => {
      const saved = await save(...args);
      proactiveState.nativeError =
        "后台主动消息同步未就绪，请重新登录或稍后重试。";
      return saved;
    });
    const view = await mounted();
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(proactiveState.policies[0]?.enabled).toBe(true);
    expect(view.get('[aria-label="后台通知状态"]').text()).toContain(
      "后台主动消息同步未就绪",
    );
    expect(view.get('.feedback[role="status"]').text()).toBe(
      "主动来信规则已保存，本机后台通知尚未就绪。",
    );
    expect(view.get('.feedback[role="status"]').text()).not.toContain(
      "已开启主动来信。",
    );
  });

  it("重新保存后后台登记恢复，清除告警并恢复正常成功反馈", async () => {
    proactiveState.nativeError = "后台通知登记失败，请重试。";
    const save = vi.mocked(saveProactivePolicy).getMockImplementation()!;
    vi.mocked(saveProactivePolicy).mockImplementationOnce(async (...args) => {
      const saved = await save(...args);
      proactiveState.nativeError = "";
      return saved;
    });
    const view = await mounted();
    expect(view.find('[aria-label="后台通知状态"]').exists()).toBe(true);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(view.find('[aria-label="后台通知状态"]').exists()).toBe(false);
    expect(view.get('.feedback[role="status"]').text()).toBe(
      "已开启主动来信。",
    );
  });

  it("没有后台错误时不增加额外提示，页面预览不展示原生登记告警", async () => {
    const view = await mounted();
    expect(view.find('[aria-label="后台通知状态"]').exists()).toBe(false);
    view.unmount();
    proactiveState.nativeError = "后台通知登记失败，请重试。";
    wrapper = mount(ProactiveView, {
      global: {
        provide: { "stellatalk:swipe-preview": true },
        stubs: { RouterLink: true, AppDialog: true, UserAvatar: true },
      },
    });
    await flushPromises();
    expect(wrapper.find('[aria-label="后台通知状态"]').exists()).toBe(false);
  });

  it("只有确实没有伙伴时显示创建入口，单伙伴只显示一个真实选项", async () => {
    const view = await mounted();
    await view.get('[role="combobox"]').trigger("click");
    expect(view.findAll('[role="option"]')).toHaveLength(1);
    wrapper?.unmount();
    workspace.personas = [];
    const empty = await mounted();
    expect(empty.find('[role="combobox"]').exists()).toBe(false);
    expect(empty.get(".empty-copy").text()).toContain("先创建一位聊天伙伴");
  });

  it("每位伙伴只显示一次，尚未聊天的伙伴也可选择；选择和渲染不会创建会话", async () => {
    workspace.personas = [partner(), partner("persona-b", "未聊天伙伴")];
    workspace.conversations = [
      chat(),
      chat("duplicate-chat"),
      { ...chat("group-chat", "persona-b"), kind: "group" },
    ];
    const view = await mounted();
    await view.get('[role="combobox"]').trigger("click");
    expect(
      view.findAll('[role="option"]').map((option) => option.text()),
    ).toEqual(["伙伴", "未聊天伙伴"]);
    await view.findAll('[role="option"]')[1]!.trigger("click");
    expect(view.get('[role="combobox"]').text()).toBe("未聊天伙伴");
    expect(workspace.createChat).not.toHaveBeenCalled();
    expect(view.find(".empty-copy").exists()).toBe(false);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(workspace.createChat).toHaveBeenCalledExactlyOnceWith("persona-b");
    expect(saveProactivePolicy).toHaveBeenCalledWith(
      "created-persona-b",
      expect.objectContaining({
        personaId: "persona-b",
        conversationTitle: "与未聊天伙伴的对话",
      }),
      0,
    );
  });

  it("两个伙伴切换时分别加载自己的配置和版本，已有会话及云端规则保持隔离", async () => {
    workspace.personas = [partner(), partner("persona-b", "第二位伙伴")];
    workspace.conversations = [
      chat(),
      chat("local-b", "persona-b", "第二个聊天"),
    ];
    proactiveState.policies = [
      policy(3),
      {
        ...policy(8),
        personaId: "persona-b",
        conversationId: "cloud-b",
        intervalMinutes: 75,
      },
    ];
    const view = await mounted();
    await choosePartner(view, "第二位伙伴");
    expect(
      view.get<HTMLInputElement>('[aria-label="检查间隔（分钟）"]').element
        .value,
    ).toBe("75");
    await view.get('[aria-label="检查间隔（分钟）"]').setValue(90);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(saveProactivePolicy).toHaveBeenLastCalledWith(
      "cloud-b",
      expect.objectContaining({
        personaId: "persona-b",
        intervalMinutes: 90,
        conversationTitle: "第二个聊天",
      }),
      8,
    );
    await choosePartner(view, "伙伴");
    expect(
      view.get<HTMLInputElement>('[aria-label="检查间隔（分钟）"]').element
        .value,
    ).toBe("30");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(saveProactivePolicy).toHaveBeenLastCalledWith(
      "other-device-chat",
      expect.objectContaining({ personaId: "persona-a", intervalMinutes: 30 }),
      3,
    );
    expect(workspace.createChat).not.toHaveBeenCalled();
  });

  it("无本机聊天的云端规则保存时创建正确伙伴的本机聊天，仍使用原规则ID和版本", async () => {
    workspace.personas = [partner("persona-b", "第二位伙伴"), partner()];
    workspace.conversations = [];
    currentRoute.query = { conversation: "other-device-chat" };
    proactiveState.policies = [policy(6)];
    const view = await mounted();
    expect(view.get('[role="combobox"]').text()).toBe("伙伴");
    expect(workspace.createChat).not.toHaveBeenCalled();
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(workspace.createChat).toHaveBeenCalledExactlyOnceWith("persona-a");
    expect(saveProactivePolicy).toHaveBeenCalledWith(
      "other-device-chat",
      expect.objectContaining({ personaId: "persona-a" }),
      6,
    );
  });

  it("创建聊天后保存失败，再次保存复用已创建的会话", async () => {
    workspace.conversations = reactive([]);
    proactiveState.policies = [];
    vi.mocked(saveProactivePolicy).mockRejectedValueOnce(new Error("稍后重试"));
    const view = await mounted();
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(view.get('[role="alert"]').text()).toContain("稍后重试");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(workspace.createChat).toHaveBeenCalledExactlyOnceWith("persona-a");
    expect(saveProactivePolicy).toHaveBeenLastCalledWith(
      "created-persona-a",
      expect.objectContaining({ personaId: "persona-a" }),
      0,
    );
  });

  it("授权期间轮询变化不会把旧草稿配上新规则版本", async () => {
    let allow!: (status: TaskNotificationStatus) => void;
    const view = await mounted();
    await view.get('[aria-label="检查间隔（分钟）"]').setValue(45);
    notifications.status.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          allow = resolve;
        }),
    );
    await view.get("form").trigger("submit");
    proactiveState.policies = [
      { ...policy(9), conversationId: "new-cloud-chat", intervalMinutes: 120 },
    ];
    allow({ permission: "granted" });
    await flushPromises();
    expect(saveProactivePolicy).toHaveBeenCalledWith(
      "other-device-chat",
      expect.objectContaining({ personaId: "persona-a", intervalMinutes: 45 }),
      1,
    );
  });

  it.each(["notification", "create-chat"] as const)(
    "%s 等待期间切号后不保存旧账号规则",
    async (step) => {
      if (step === "create-chat") workspace.conversations = [];
      const view = await mounted();
      let finish!: () => void;
      if (step === "notification")
        notifications.status.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finish = () => resolve({ permission: "granted" });
            }),
        );
      else
        workspace.createChat.mockImplementationOnce(
          (personaId) =>
            new Promise((resolve) => {
              finish = () => resolve(chat("late-created", personaId));
            }),
        );
      await view.get("form").trigger("submit");
      await flushPromises();
      session.accessToken = "another-account-session";
      finish();
      await flushPromises();
      expect(saveProactivePolicy).not.toHaveBeenCalled();
      expect(view.get('[role="alert"]').text()).toContain("账号已切换");
    },
  );

  it("规则仍在加载时不允许保存默认配置，键盘可切换唯一的伙伴选项", async () => {
    let loaded!: () => void;
    workspace.personas.push(partner("persona-b", "第二位伙伴"));
    vi.mocked(loadProactivePolicies).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          loaded = () => resolve(proactiveState.policies);
        }),
    );
    const view = await mounted();
    expect(
      view.get('[aria-label="保存主动来信设置"]').attributes("disabled"),
    ).toBeDefined();
    await view.get("form").trigger("submit");
    expect(saveProactivePolicy).not.toHaveBeenCalled();
    loaded();
    await flushPromises();
    await view
      .get('[role="combobox"]')
      .trigger("keydown", { key: "ArrowDown" });
    await view
      .get('[role="combobox"]')
      .trigger("keydown", { key: "ArrowDown" });
    await view.get('[role="combobox"]').trigger("keydown", { key: "Enter" });
    expect(view.get('[role="combobox"]').text()).toBe("第二位伙伴");
  });
  it("首屏显示伙伴，开关、通知、精确参数和运行记录默认收起", async () => {
    const view = await mounted();
    expect(
      view
        .get("#proactive-editor")
        .element.compareDocumentPosition(view.get(".policy-list").element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      view.get<HTMLDetailsElement>(".advanced-settings").element.open,
    ).toBe(false);
    expect(view.get<HTMLDetailsElement>(".policy-record").element.open).toBe(
      false,
    );
    expect(view.find(".frequency-options").exists()).toBe(false);
    expect(
      view.find('.advanced-settings [aria-label="开启主动来信"]').exists(),
    ).toBe(true);
    expect(
      view.find('.advanced-settings [aria-label="主动来信消息提醒"]').exists(),
    ).toBe(true);
    await view.get('input[aria-label="检查间隔（分钟）"]').trigger("invalid");
    expect(
      view.get<HTMLDetailsElement>(".advanced-settings").element.open,
    ).toBe(true);
  });

  it("用户直接调整精确频率后保存，保留免打扰与空闲时间", async () => {
    const view = await mounted();
    const fields = view.findAll('input[type="number"]');
    await fields[0]!.setValue(15);
    await fields[1]!.setValue(40);
    await fields[2]!.setValue(5);
    await fields[4]!.setValue(60);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(saveProactivePolicy).toHaveBeenCalledWith(
      "other-device-chat",
      expect.objectContaining({
        intervalMinutes: 15,
        probabilityPercent: 40,
        dailyLimit: 5,
        cooldownMinutes: 60,
        idleMinutes: 30,
        quietStart: "23:00",
        quietEnd: "08:00",
      }),
      1,
    );
  });

  it("旧规则使用自定义数值时不会被默认预设覆盖", async () => {
    proactiveState.policies = [
      {
        ...policy(),
        intervalMinutes: 45,
        probabilityPercent: 33,
        dailyLimit: 7,
        cooldownMinutes: 200,
      },
    ];
    const view = await mounted();
    expect(view.find(".frequency-options").exists()).toBe(false);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(saveProactivePolicy).toHaveBeenCalledWith(
      "other-device-chat",
      expect.objectContaining({
        intervalMinutes: 45,
        probabilityPercent: 33,
        dailyLimit: 7,
        cooldownMinutes: 200,
      }),
      1,
    );
  });

  it("新规则默认开启，首次保存提交开启状态和版本0", async () => {
    proactiveState.policies = [];
    const view = await mounted();
    expect(
      view.get<HTMLInputElement>('[aria-label="开启主动来信"]').element.checked,
    ).toBe(true);
    expect(saveProactivePolicy).not.toHaveBeenCalled();
    expect(notifications.request).not.toHaveBeenCalled();
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(saveProactivePolicy).toHaveBeenCalledWith(
      "local-chat",
      expect.objectContaining({ enabled: true, personaId: "persona-a" }),
      0,
    );
  });

  it("读取已暂停规则时保留用户关闭状态", async () => {
    proactiveState.policies = [{ ...policy(), enabled: false }];
    const view = await mounted();
    expect(
      view.get<HTMLInputElement>('[aria-label="开启主动来信"]').element.checked,
    ).toBe(false);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(saveProactivePolicy).toHaveBeenCalledWith(
      "other-device-chat",
      expect.objectContaining({ enabled: false }),
      1,
    );
  });

  it("按伙伴关联切换规则后使用新版本保存，同时保留未保存的参数", async () => {
    const view = await mounted();
    const interval = view.get('input[type="number"]');
    await interval.setValue(45);
    await view
      .findAll("button")
      .find((button) => button.text() === "暂停")!
      .trigger("click");
    await flushPromises();
    expect((interval.element as HTMLInputElement).value).toBe("45");
    expect(
      view.get<HTMLInputElement>('[aria-label="开启主动来信"]').element.checked,
    ).toBe(false);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(saveProactivePolicy).toHaveBeenLastCalledWith(
      "other-device-chat",
      expect.objectContaining({
        enabled: false,
        intervalMinutes: 45,
        personaId: "persona-a",
      }),
      2,
    );
  });

  it("轮询变化不覆盖草稿，发生冲突后显式重新读取会载入所选规则及版本", async () => {
    const view = await mounted();
    const interval = view.get('input[type="number"]');
    await interval.setValue(45);
    proactiveState.policies = [{ ...policy(5), intervalMinutes: 90 }];
    await flushPromises();
    expect((interval.element as HTMLInputElement).value).toBe("45");
    vi.mocked(saveProactivePolicy).mockRejectedValueOnce(
      new Error("设置已在其他设备更新"),
    );
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(view.get('[role="alert"]').text()).toContain("其他设备更新");
    await view
      .findAll("button")
      .find((button) => button.text() === "重新读取")!
      .trigger("click");
    await flushPromises();
    expect((interval.element as HTMLInputElement).value).toBe("90");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(saveProactivePolicy).toHaveBeenLastCalledWith(
      "other-device-chat",
      expect.objectContaining({ intervalMinutes: 90 }),
      5,
    );
  });

  it.each(["denied", "unsupported"] as const)(
    "通知权限 %s 时不保存启用规则，也不回退应用内提醒",
    async (permission) => {
      notifications.status.mockResolvedValue({ permission });
      notifications.request.mockResolvedValue(permission);
      const view = await mounted();
      await view.get("form").trigger("submit");
      await flushPromises();
      expect(notifications.request).toHaveBeenCalledOnce();
      expect(saveProactivePolicy).not.toHaveBeenCalled();
      expect(view.get('[role="alert"]').text()).toContain("设置未保存");
      expect(view.text()).not.toContain("应用内横幅");
      expect(view.text()).toContain("关闭系统通知后保存");
    },
  );

  it("用户允许通知后保存，已有授权不重复申请", async () => {
    notifications.status.mockResolvedValue({ permission: "default" });
    notifications.request.mockImplementationOnce(async () => {
      notifications.status.mockResolvedValue({
        permission: "granted",
        headsUpEnabled: true,
      });
      return "granted";
    });
    const view = await mounted();
    expect(notifications.request).not.toHaveBeenCalled();
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(notifications.request).toHaveBeenCalledOnce();
    expect(saveProactivePolicy).toHaveBeenCalledOnce();
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(notifications.request).toHaveBeenCalledOnce();
    expect(saveProactivePolicy).toHaveBeenCalledTimes(2);
  });

  it.each([
    { enabled: false, notificationsEnabled: true },
    { enabled: true, notificationsEnabled: false },
  ])("保存 %j 不要求系统通知权限", async (config) => {
    notifications.status.mockResolvedValue({ permission: "denied" });
    proactiveState.policies = [{ ...policy(), ...config }];
    const view = await mounted();
    const reads = notifications.status.mock.calls.length;
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(notifications.status).toHaveBeenCalledTimes(reads);
    expect(notifications.request).not.toHaveBeenCalled();
    expect(saveProactivePolicy).toHaveBeenCalledWith(
      "other-device-chat",
      expect.objectContaining(config),
      1,
    );
  });

  it("列表开启规则拒绝通知时保持暂停，暂停现有规则不询问权限", async () => {
    notifications.status.mockResolvedValue({ permission: "denied" });
    notifications.request.mockResolvedValue("denied");
    proactiveState.policies = [{ ...policy(), enabled: false }];
    const view = await mounted();
    await view
      .findAll("button")
      .find((button) => button.text() === "开启")!
      .trigger("click");
    await flushPromises();
    expect(saveProactivePolicy).not.toHaveBeenCalled();
    expect(view.get('[role="alert"]').text()).toContain("主动来信未开启");
    expect(proactiveState.policies[0]?.enabled).toBe(false);
    proactiveState.policies = [policy()];
    await flushPromises();
    const reads = notifications.status.mock.calls.length;
    await view
      .findAll("button")
      .find((button) => button.text() === "暂停")!
      .trigger("click");
    await flushPromises();
    expect(notifications.status).toHaveBeenCalledTimes(reads);
    expect(notifications.request).toHaveBeenCalledOnce();
    expect(saveProactivePolicy).toHaveBeenCalledWith(
      "other-device-chat",
      expect.objectContaining({ enabled: false }),
      1,
    );
  });

  it("频道允许通知但关闭悬浮时保存规则，提供系统设置入口", async () => {
    notifications.status.mockResolvedValue({
      permission: "granted",
      headsUpEnabled: false,
    });
    const view = await mounted();
    expect(view.text()).toContain("悬浮提醒未开启");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(notifications.request).not.toHaveBeenCalled();
    expect(saveProactivePolicy).toHaveBeenCalledOnce();
    await view
      .findAll("button")
      .find((button) => button.text() === "系统通知设置")!
      .trigger("click");
    await flushPromises();
    expect(notifications.settings).toHaveBeenCalledOnce();
    expect(view.text()).toContain("已打开系统通知设置");
  });

  it("权限拒绝后保留草稿并可进入系统设置，返回时重新检查权限", async () => {
    notifications.status.mockResolvedValue({ permission: "denied" });
    notifications.request.mockResolvedValue("denied");
    const view = await mounted();
    const interval = view.get('input[type="number"]');
    await interval.setValue(45);
    await view.get("form").trigger("submit");
    await flushPromises();
    await view
      .findAll("button")
      .find((button) => button.text() === "系统通知设置")!
      .trigger("click");
    await flushPromises();
    expect(notifications.settings).toHaveBeenCalledOnce();
    notifications.status.mockResolvedValue({ permission: "granted" });
    window.dispatchEvent(new Event("focus"));
    await flushPromises();
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(notifications.request).toHaveBeenCalledOnce();
    expect(saveProactivePolicy).toHaveBeenCalledWith(
      "other-device-chat",
      expect.objectContaining({ intervalMinutes: 45 }),
      1,
    );
  });
});
