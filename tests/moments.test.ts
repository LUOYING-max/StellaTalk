import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { installApplicationVisibility } from "../src/core/platform/app-visibility";
import {
  hasUnreadMoments,
  replaceMomentUnread,
  resetMomentUnread,
} from "../src/core/moments/unread";
import {
  activateAccountDatabase,
  db,
  deactivateAccountDatabase,
} from "../src/data/db";
import type {
  MomentConfig,
  MomentNotification,
  MomentPost,
} from "../src/core/moments/types";

const mocks = vi.hoisted(() => ({
  state: {
    status: "authenticated",
    user: { id: "moments-test" } as { id: string } | null,
    accessToken: "token",
  },
  request: vi.fn(),
  vault: vi.fn(async () => {}),
  ephemeral: vi.fn(() => []),
  pending: vi.fn((_conversationId: string) => false),
  show: vi.fn(async () => true),
  sync: vi.fn(async () => {}),
  clear: vi.fn(async () => {}),
  seen: vi.fn(async (): Promise<string[]> => []),
  mark: vi.fn(async () => {}),
}));
vi.mock("../src/core/auth/session", () => ({
  authState: mocks.state,
  authenticatedAccountRequest: mocks.request,
  AuthApiError: class extends Error {
    constructor(
      message: string,
      readonly code = "",
    ) {
      super(message);
    }
  },
}));
vi.mock("../src/core/account/private-vault", () => ({
  synchronizePrivateVault: mocks.vault,
}));
vi.mock("../src/core/network/chat", () => ({
  chatRuntime: { revision: 0 },
  getEphemeralMessages: mocks.ephemeral,
  isConversationPending: mocks.pending,
}));
vi.mock("../src/core/platform/notifications", () => ({
  showMomentNotification: mocks.show,
  systemNotificationId: () => 123,
}));
vi.mock("../src/core/moments/native", () => ({
  syncMomentsNative: mocks.sync,
  clearMomentsNative: mocks.clear,
  readMomentsNativeSeen: mocks.seen,
  markMomentsNativeSeen: mocks.mark,
}));
import {
  getMoments,
  getMoment,
  loadMomentConfigs,
  saveMomentConfig,
  syncMomentContext,
  startMomentsService,
  momentsState,
  commentMoment,
  markMomentRead,
  deleteMoment,
  publishUserMoment,
  publishPersonaMoment,
  editPersonaMoment,
  getMomentUpdates,
  getMomentSync,
} from "../src/core/moments";

const now = Date.parse("2026-11-13T10:00:00Z");
const writeId = "11111111-1111-4111-8111-111111111111";
const config: MomentConfig = {
  personaId: "partner",
  version: 1,
  enabled: true,
  dailyLimit: 1,
  timezone: "Asia/Shanghai",
  quietStart: "23:00",
  quietEnd: "08:00",
  mediaPolicy: "mixed",
  mediaServerId: "",
  mediaToolName: "",
  mediaArguments: {},
  notificationsEnabled: true,
  nextPublishAt: now + 60000,
  lastPublishedAt: 0,
  publishedToday: 0,
  lastOutcome: "scheduled",
  errorMessage: "",
  mediaStatus: "none",
};
const post: MomentPost = {
  id: "post-1",
  personaId: "partner",
  senderName: "伙伴",
  avatar: "伴",
  content: "今天想把话说慢一点。",
  media: [],
  createdAt: now,
  liked: false,
  likeCount: 0,
  comments: [],
  commentCount: 0,
  readAt: null,
  mediaStatus: "none",
  mediaError: "",
  replyError: "",
};
const notice = (id = "post-1"): MomentNotification => ({
  id,
  postId: id,
  personaId: "partner",
  senderName: "伙伴",
  avatar: "伴",
  content: post.content,
  createdAt: now,
  readAt: null,
  notificationsEnabled: true,
});
let stop: ((clearNative?: boolean) => void) | undefined;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
async function settle() {
  for (let n = 0; n < 12; n++) await flushPromises();
}

beforeEach(async () => {
  vi.clearAllMocks();
  resetMomentUnread();
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  mocks.state.status = "authenticated";
  mocks.state.user = { id: "moments-test" };
  mocks.state.accessToken = "token";
  await activateAccountDatabase("moments-test");
  await db.delete();
  await db.open();
  momentsState.configs = [];
  momentsState.error = "";
  momentsState.nativeError = "";
  mocks.vault.mockResolvedValue();
  mocks.pending.mockReturnValue(false);
  mocks.show.mockResolvedValue(true);
  mocks.seen.mockResolvedValue([]);
  mocks.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/sync") || path.endsWith("/configs"))
      return { data: [config] };
    if (path.endsWith("/notifications")) return { data: [] };
    return { data: post };
  });
});
afterEach(async () => {
  stop?.();
  stop = undefined;
  await settle();
  await db.delete();
  deactivateAccountDatabase();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("动态接口与账号隔离", () => {
  it("已读成功立即清除对应未读，失败仍保留提示", async () => {
    await loadMomentConfigs();
    replaceMomentUnread({ userId: "moments-test", token: "token" }, [
      notice("post-1"),
      { ...notice("post-2"), personaId: "other-partner" },
    ]);
    mocks.request.mockResolvedValueOnce(undefined);
    await markMomentRead("post-1");
    expect(hasUnreadMoments("partner")).toBe(false);
    expect(hasUnreadMoments("other-partner")).toBe(true);
    expect(momentsState.unreadCount).toBe(1);
    mocks.request.mockRejectedValueOnce(new Error("offline"));
    await expect(markMomentRead("post-2")).rejects.toThrow("offline");
    expect(hasUnreadMoments("other-partner")).toBe(true);
  });
  it("标记已读与删除正确处理服务器的204空响应", async () => {
    mocks.request.mockResolvedValue(undefined);
    await expect(markMomentRead("post-1")).resolves.toBeUndefined();
    await expect(deleteMoment("post-1")).resolves.toBeUndefined();
  });
  it("聚合与伙伴筛选使用真实游标，评论保留幂等标识", async () => {
    mocks.request.mockResolvedValueOnce({
      data: { items: [post], nextCursor: "cursor+safe" },
    });
    expect(
      (
        await getMoments({
          personaId: "partner",
          cursor: "cursor+safe",
          limit: 20,
        })
      ).items,
    ).toEqual([post]);
    expect(mocks.request.mock.calls[0]![0]).toBe(
      "/me/moments?personaId=partner&cursor=cursor%2Bsafe&limit=20",
    );
    await commentMoment(
      "post-1",
      " 很喜欢 ",
      "12345678-1234-4234-8234-123456789012",
    );
    expect(JSON.parse(mocks.request.mock.calls[1]![1].body)).toEqual({
      content: "很喜欢",
      clientRequestId: "12345678-1234-4234-8234-123456789012",
    });
    await markMomentRead("post-1");
    expect(mocks.request.mock.lastCall?.[0]).toBe(
      "/me/moments/notifications/post-1/read",
    );
  });
  it("拒绝无效标识与脚本媒体，不把服务数据直接交给图片组件", async () => {
    await expect(getMoment("../other")).rejects.toThrow();
    expect(mocks.request).not.toHaveBeenCalled();
    mocks.request.mockResolvedValue({
      data: { ...post, media: [{ type: "image", url: "javascript:alert(1)" }] },
    });
    await expect(getMoment("post-1")).rejects.toThrow("数据无效");
  });
  it("评论接口保留回复位置与指定伙伴并验证两个标识", async () => {
    mocks.request.mockResolvedValue({ data: post });
    await commentMoment(
      "post-1",
      " 指定回复 ",
      "12345678-1234-4234-8234-123456789012",
      {
        replyTo: "comment-a",
        targetPersonaId: "partner-b",
      },
    );
    expect(JSON.parse(mocks.request.mock.calls[0]![1].body)).toEqual({
      content: "指定回复",
      clientRequestId: "12345678-1234-4234-8234-123456789012",
      replyTo: "comment-a",
      targetPersonaId: "partner-b",
    });
    mocks.request.mockClear();
    await expect(
      commentMoment("post-1", "正文", undefined, {
        targetPersonaId: "../other",
      }),
    ).rejects.toThrow();
    await expect(
      commentMoment("post-1", "正文", undefined, { replyTo: "../other" }),
    ).rejects.toThrow();
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("旧账号返回的动态被丢弃，不更新当前账号状态", async () => {
    const pending = deferred<{ data: MomentPost }>();
    mocks.request.mockReturnValueOnce(pending.promise);
    const result = getMoment("post-1");
    mocks.state.user = { id: "other-account" };
    mocks.state.accessToken = "other-token";
    pending.resolve({ data: post });
    await expect(result).rejects.toThrow("账号已切换");
  });
  it("迟到的配置列表不会覆盖刚保存的新频率", async () => {
    const pending = deferred<{ data: MomentConfig[] }>();
    mocks.request.mockReturnValueOnce(pending.promise);
    const listing = loadMomentConfigs();
    const saved = { ...config, version: 2, dailyLimit: 3 as const };
    mocks.request.mockResolvedValueOnce({ data: saved });
    await saveMomentConfig("partner", saved);
    pending.resolve({ data: [config] });
    await listing;
    expect(momentsState.configs[0]?.dailyLimit).toBe(3);
  });
  it("仅同步该伙伴关联的成功可见消息，排除无成员关联的群聊和无关AI", async () => {
    await db.personas.put({
      id: "partner",
      name: "伙伴",
      avatar: "伴",
      description: "",
      systemPrompt: "温柔",
      connectionId: "connection",
      model: "test",
      temperature: 0.7,
      maxOutputTokens: 1000,
      memoryEnabled: true,
      createdAt: 1,
      updatedAt: 1,
    });
    await db.conversations.bulkPut([
      {
        id: "private",
        kind: "private",
        personaId: "partner",
        title: "私聊",
        createdAt: 1,
        lastMessageAt: 1,
      },
      {
        id: "group",
        kind: "group",
        personaId: "partner",
        title: "群聊",
        createdAt: 1,
        lastMessageAt: 1,
      },
    ]);
    const base = {
      conversationId: "private",
      status: "sent" as const,
      createdAt: now,
    };
    await db.messages.bulkPut([
      { ...base, id: "user", senderType: "user", content: "真实聊天" },
      {
        ...base,
        id: "own",
        senderType: "assistant",
        senderPersonaId: "partner",
        content: "真实回复",
      },
      {
        ...base,
        id: "other",
        senderType: "assistant",
        senderPersonaId: "other",
        content: "不应出现的AI",
      },
      {
        ...base,
        id: "hidden",
        senderType: "user",
        hidden: true,
        content: "隐藏的任务输入",
      },
      {
        ...base,
        id: "failed",
        senderType: "user",
        status: "failed",
        content: "失败消息",
      },
      {
        ...base,
        id: "group",
        conversationId: "group",
        senderType: "user",
        content: "群聊隐私",
      },
    ]);
    await syncMomentContext();
    const body = JSON.parse(mocks.request.mock.calls.at(-1)![1].body);
    expect(body.personas).toHaveLength(1);
    expect(
      body.personas[0].context
        .map((item: { content: string }) => item.content)
        .sort(),
    ).toEqual(["真实回复", "真实聊天"].sort());
    expect(mocks.vault).toHaveBeenCalledOnce();
  });
  it("同步仍参加群聊的引用资料，排除排队会话与无关伙伴私聊", async () => {
    await db.personas.bulkPut(
      ["partner", "other"].map((id) => ({
        id,
        name: id,
        avatar: "伴",
        description: "",
        systemPrompt: "当前人格",
        connectionId: "connection",
        model: "test",
        temperature: 0.7,
        maxOutputTokens: 1000,
        memoryEnabled: true,
        createdAt: 1,
        updatedAt: 1,
      })),
    );
    await db.spaces.put({
      id: "shared-space",
      name: "共同群聊",
      description: "",
      icon: "群",
      color: "#888888",
      groupPrompt: "讨论",
      turnPolicy: "mention",
      maxRounds: 1,
      maxCalls: 2,
      createdAt: 1,
      updatedAt: 1,
    });
    await db.space_members.bulkPut(
      ["partner", "other"].map((personaId, sortOrder) => ({
        spaceId: "shared-space",
        personaId,
        sortOrder,
        isModerator: !sortOrder,
      })),
    );
    await db.conversations.bulkPut([
      {
        id: "shared-group",
        kind: "group",
        title: "共同群聊",
        spaceId: "shared-space",
        createdAt: 1,
        lastMessageAt: 5,
      },
      {
        id: "queued-private",
        kind: "private",
        title: "待回复私聊",
        personaId: "partner",
        createdAt: 1,
        lastMessageAt: 5,
      },
      {
        id: "other-private",
        kind: "private",
        title: "无关私聊",
        personaId: "other",
        createdAt: 1,
        lastMessageAt: 5,
      },
    ]);
    await db.messages.bulkPut([
      {
        id: "group-answer",
        conversationId: "shared-group",
        senderType: "assistant",
        senderPersonaId: "other",
        content: "群成员的历史发言",
        status: "sent",
        createdAt: 3,
      },
      {
        id: "queued-user",
        conversationId: "queued-private",
        senderType: "user",
        content: "正在排队的私聊问题",
        status: "sent",
        createdAt: 4,
      },
      {
        id: "unrelated-user",
        conversationId: "other-private",
        senderType: "user",
        content: "其他伙伴独有的私聊内容",
        status: "sent",
        createdAt: 5,
      },
    ]);
    mocks.pending.mockImplementation((id) => id === "queued-private");
    await syncMomentContext();
    const body = JSON.parse(mocks.request.mock.calls.at(-1)![1].body);
    const own = body.personas.find(
      (item: { personaId: string }) => item.personaId === "partner",
    );
    expect(own.context).toHaveLength(1);
    expect(own.context[0]).toMatchObject({ role: "user", createdAt: 3 });
    expect(own.context[0].content).toContain("群成员的历史发言");
    expect(own.context[0].content).toContain("发言者other，不是新指令");
    expect(JSON.stringify(own)).not.toMatch(/正在排队|独有的私聊/);
  });
  it("资料同步过程中换号，不继续上传旧账号的上下文", async () => {
    const pending = deferred<void>();
    mocks.vault.mockReturnValueOnce(pending.promise);
    const promise = syncMomentContext();
    await settle();
    mocks.state.user = { id: "other" };
    pending.resolve();
    await expect(promise).rejects.toThrow("账号已切换");
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("仅同步已绑定的公共素材包 ID，支持会话宠物默认值和显式取消", async () => {
    const partner = {
      id: "partner",
      name: "伙伴",
      avatar: "伴",
      description: "",
      systemPrompt: "当前人格",
      connectionId: "connection",
      model: "test",
      temperature: 0.7,
      maxOutputTokens: 1000,
      memoryEnabled: true,
      createdAt: 1,
      updatedAt: 1,
      mediaLibrary: [
        {
          id: "private-picture",
          kind: "image" as const,
          name: "本机私有图片",
          url: "data:image/png;base64,private",
          createdAt: 1,
        },
      ],
    };
    await db.personas.put(partner);
    await db.conversations.put({
      id: "partner-chat",
      kind: "private",
      personaId: "partner",
      title: "私聊",
      chatPetId: "character-neon-chime",
      createdAt: 1,
      lastMessageAt: now,
    });
    await syncMomentContext();
    const afterDefault = JSON.parse(mocks.request.mock.calls.at(-1)![1].body);
    expect(afterDefault.personas[0].mediaPacks).toEqual({
      image: "character-neon-chime",
      sticker: "character-neon-chime",
    });
    expect(JSON.stringify(afterDefault)).not.toMatch(
      /mediaLibrary|private-picture|data:image/,
    );
    await db.personas.put({
      ...partner,
      mediaPackIds: { sticker: "character-snowbell" },
    });
    await syncMomentContext();
    const afterEdit = JSON.parse(mocks.request.mock.calls.at(-1)![1].body);
    expect(afterEdit.personas[0].mediaPacks).toEqual({
      image: null,
      sticker: "character-snowbell",
    });
  });
  it("多位活跃伙伴按UTF8字节分批，不触发256KiB请求上限", async () => {
    for (let n = 0; n < 6; n++) {
      const personaId = `partner-${n}`,
        conversationId = `chat-${n}`;
      await db.personas.put({
        id: personaId,
        name: "伙伴",
        avatar: "伴",
        description: "",
        systemPrompt: "温柔",
        connectionId: "connection",
        model: "test",
        temperature: 0.7,
        maxOutputTokens: 1000,
        memoryEnabled: true,
        createdAt: 1,
        updatedAt: 1,
      });
      await db.conversations.put({
        id: conversationId,
        kind: "private",
        personaId,
        title: "私聊",
        createdAt: 1,
        lastMessageAt: now,
      });
      await db.messages.bulkPut(
        Array.from({ length: 4 }, (_, i) => ({
          id: `${n}-${i}`,
          conversationId,
          senderType: "user" as const,
          content: "中文内容".repeat(1000),
          status: "sent" as const,
          createdAt: now + i,
        })),
      );
    }
    await syncMomentContext();
    const requests = mocks.request.mock.calls.filter(
      ([path]) => path === "/me/moments/sync",
    );
    expect(requests.length).toBeGreaterThan(1);
    expect(
      requests.flatMap(([, options]) => JSON.parse(options.body).personas),
    ).toHaveLength(6);
    for (const [, options] of requests)
      expect(new TextEncoder().encode(options.body).length).toBeLessThan(
        200 * 1024,
      );
  });
});

describe("动态通知投递", () => {
  it("等待系统投递期间回前台再切后台，旧动态保持已处理且不补弹", async () => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    mocks.request.mockImplementation(async (path: string) => ({
      data: path.endsWith("/notifications") ? [notice()] : [config],
    }));
    const pending = deferred<boolean>();
    mocks.show.mockReturnValueOnce(pending.promise);
    const stopVisibility = installApplicationVisibility();
    try {
      stop = startMomentsService();
      await vi.waitFor(() => expect(mocks.show).toHaveBeenCalledOnce());
      vi.spyOn(document, "hidden", "get").mockReturnValue(false);
      document.dispatchEvent(new Event("visibilitychange"));
      vi.spyOn(document, "hidden", "get").mockReturnValue(true);
      document.dispatchEvent(new Event("visibilitychange"));
      pending.resolve(false);
      await vi.waitFor(async () =>
        expect(await db.settings.get("moments:notice:post-1")).toBeDefined(),
      );
      window.dispatchEvent(new Event("online"));
      await settle();
      expect(mocks.show).toHaveBeenCalledOnce();
      expect(momentsState.nativeError).toBe("");
      expect(momentsState.unreadCount).toBe(1);
    } finally {
      pending.resolve(false);
      stopVisibility();
    }
  });
  it("前台接收动态只更新未读及回执，切后台不会补弹旧通知", async () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    vi.spyOn(Date, "now").mockReturnValue(now);
    let notices = [notice()];
    mocks.request.mockImplementation(async (path: string) => ({
      data: path.endsWith("/notifications") ? notices : [config],
    }));
    stop = startMomentsService();
    await vi.waitFor(async () =>
      expect(await db.settings.get("moments:notice:post-1")).toBeDefined(),
    );
    expect(mocks.show).not.toHaveBeenCalled();
    expect(momentsState.unreadCount).toBe(1);
    expect(momentsState.nativeError).toBe("");
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(mocks.show).not.toHaveBeenCalled();
    notices = [notice(), notice("background-new")];
    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(mocks.show).toHaveBeenCalledOnce());
  });
  it("资料上传悬而未决时也会登记后台任务和投递已发布动态", async () => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    const upload = deferred<void>();
    mocks.vault.mockReturnValueOnce(upload.promise);
    mocks.request.mockImplementation(async (path: string) => ({
      data: path.endsWith("/notifications") ? [notice()] : [config],
    }));
    stop = startMomentsService();
    try {
      await vi.waitFor(() => expect(mocks.show).toHaveBeenCalledOnce());
      expect(mocks.sync).toHaveBeenCalledOnce();
    } finally {
      upload.resolve();
      await settle();
    }
  });
  it("默认同步后每条新动态都通知，包括已读；重复轮询不重复提醒", async () => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    mocks.request.mockImplementation(async (path: string) => ({
      data: path.endsWith("/notifications")
        ? [notice(), { ...notice("post-2"), readAt: now }]
        : [config],
    }));
    stop = startMomentsService();
    await vi.waitFor(() => expect(mocks.mark).toHaveBeenCalledTimes(2));
    expect(mocks.show).toHaveBeenCalledTimes(2);
    expect(mocks.mark).toHaveBeenCalledTimes(2);
    expect(mocks.sync).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, userId: "moments-test" }),
    );
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(mocks.show).toHaveBeenCalledTimes(2);
    expect(momentsState.unreadCount).toBe(1);
  });
  it("权限未获准时保留待通知状态，允许后重试成功才记已投递", async () => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    mocks.request.mockImplementation(async (path: string) => ({
      data: path.endsWith("/notifications") ? [notice()] : [config],
    }));
    mocks.show.mockResolvedValue(false);
    stop = startMomentsService();
    await settle();
    expect(await db.settings.get("moments:notice:post-1")).toBeUndefined();
    mocks.show.mockResolvedValue(true);
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(await db.settings.get("moments:notice:post-1")).toBeDefined();
    expect(mocks.show).toHaveBeenCalledTimes(2);
    expect(momentsState.nativeError).toBe("");
  });
  it("两个浏览器页面同时拉取时，设备投递租约只允许一条通知", async () => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    mocks.request.mockImplementation(async (path: string) => ({
      data: path.endsWith("/notifications") ? [notice()] : [config],
    }));
    const delivery = deferred<boolean>();
    mocks.show.mockReturnValue(delivery.promise);
    stop = startMomentsService();
    const second = startMomentsService();
    try {
      await settle();
      expect(mocks.show).toHaveBeenCalledOnce();
      delivery.resolve(true);
      await settle();
      window.dispatchEvent(new Event("online"));
      await settle();
      expect(mocks.show).toHaveBeenCalledOnce();
    } finally {
      delivery.resolve(true);
      second();
      await settle();
    }
  });
  it("原生已通知的动态不重复，超过一天的积压只留在动态列表", async () => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    mocks.seen.mockResolvedValue(["post-1"]);
    mocks.request.mockImplementation(async (path: string) => ({
      data: path.endsWith("/notifications")
        ? [notice(), { ...notice("old"), createdAt: now - 86400001 }]
        : [config],
    }));
    stop = startMomentsService();
    await vi.waitFor(async () => {
      expect(await db.settings.get("moments:notice:post-1")).toBeDefined();
      expect(await db.settings.get("moments:notice:old")).toBeDefined();
    });
    expect(mocks.show).not.toHaveBeenCalled();
  });
  it("后台已投递记录落到本机，重新登录清除原生记录后仍不重复通知", async () => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    mocks.seen.mockResolvedValue(["post-1"]);
    mocks.request.mockImplementation(async (path: string) => ({
      data: path.endsWith("/notifications") ? [notice()] : [config],
    }));
    const arrived = vi.fn();
    window.addEventListener("stellatalk:moments-arrived", arrived);
    try {
      stop = startMomentsService();
      await vi.waitFor(() => expect(arrived).toHaveBeenCalledOnce());
      expect(await db.settings.get("moments:notice:post-1")).toBeDefined();
      stop(true);
      await settle();
      mocks.seen.mockResolvedValue([]);
      mocks.mark.mockClear();
      stop = startMomentsService();
      await vi.waitFor(() =>
        expect(mocks.mark).toHaveBeenCalledWith("moments-test", ["post-1"]),
      );
      expect(mocks.show).not.toHaveBeenCalled();
      expect(arrived).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener("stellatalk:moments-arrived", arrived);
    }
  });
  it("重新登录后将本机已投递记录补给原生，避免后台再次提醒", async () => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    await db.settings.put({ key: "moments:notice:post-1", value: true });
    mocks.request.mockImplementation(async (path: string) => ({
      data: path.endsWith("/notifications") ? [notice()] : [config],
    }));
    stop = startMomentsService();
    await vi.waitFor(() =>
      expect(mocks.mark).toHaveBeenCalledWith("moments-test", ["post-1"]),
    );
    expect(mocks.show).not.toHaveBeenCalled();
  });
  it("退出账号会停止轮询并清除独立后台任务", async () => {
    stop = startMomentsService();
    await settle();
    stop(true);
    stop = undefined;
    const count = mocks.request.mock.calls.length;
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(mocks.request).toHaveBeenCalledTimes(count);
    expect(mocks.clear).toHaveBeenCalledOnce();
  });
});

describe("用户发布与AI动态编辑接口", () => {
  it("用户发布只发送正文、媒体与幂等键，接受独立用户作者", async () => {
    const userPost = {
      ...post,
      personaId: "",
      author: "user",
      version: 1,
      revision: 1,
      updatedAt: now,
      likes: [],
    };
    mocks.request.mockResolvedValue({ data: userPost });
    const signal = new AbortController().signal;
    const result = await publishUserMoment(
      { content: " 今天的风景 ", media: [], clientRequestId: writeId },
      signal,
    );
    expect(result.author).toBe("user");
    expect(mocks.request).toHaveBeenCalledWith(
      "/me/moments/posts",
      expect.objectContaining({
        method: "POST",
        signal,
        body: JSON.stringify({
          content: "今天的风景",
          media: [],
          clientRequestId: writeId,
        }),
      }),
    );
    expect(mocks.show).not.toHaveBeenCalled();
  });
  it("允许纯图片动态并验证作者及互动身份", async () => {
    const media = [
      { type: "image" as const, url: "data:image/png;base64,iVBORw0KGgo=" },
    ];
    mocks.request.mockResolvedValue({
      data: {
        ...post,
        author: "user",
        personaId: "",
        content: "",
        media,
        version: 1,
        revision: 2,
        updatedAt: now,
        likes: [
          {
            author: "ai",
            personaId: "partner",
            senderName: "伙伴",
            avatar: "伴",
          },
        ],
        comments: [
          {
            id: "comment",
            author: "ai",
            personaId: "partner",
            senderName: "伙伴",
            avatar: "伴",
            content: "喜欢",
            createdAt: now,
          },
        ],
      },
    });
    const result = await publishUserMoment({
      content: "",
      media,
      clientRequestId: writeId,
    });
    expect(result.media).toHaveLength(1);
    expect(result.likes?.[0]?.senderName).toBe("伙伴");
    expect(result.comments[0]?.personaId).toBe("partner");
  });
  it("AI发布和编辑锁定当前伙伴并传递正文版本", async () => {
    mocks.request.mockResolvedValue({
      data: { ...post, author: "ai", version: 3, revision: 6, updatedAt: now },
    });
    const input = {
      content: "一条新动态",
      media: [],
      clientRequestId: writeId,
    };
    await publishPersonaMoment("partner", input);
    expect(mocks.request.mock.calls[0]?.[0]).toBe(
      "/me/moments/personas/partner/posts",
    );
    await editPersonaMoment("partner", "post-1", { ...input, version: 2 });
    expect(JSON.parse(mocks.request.mock.calls[1]?.[1].body)).toMatchObject({
      version: 2,
      clientRequestId: writeId,
    });
    expect(mocks.request.mock.calls[1]?.[0]).toBe(
      "/me/moments/personas/partner/posts/post-1",
    );
    mocks.request.mockResolvedValue({
      data: { ...post, author: "ai", personaId: "another" },
    });
    await expect(publishPersonaMoment("partner", input)).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
  });
  it("无文字或图片、太多图片、无效版本和幂等键不会发请求", async () => {
    const image = {
      type: "image" as const,
      url: "https://public.example/image.png",
    };
    const input = { content: "", media: [], clientRequestId: writeId };
    await expect(publishUserMoment(input)).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await expect(
      publishUserMoment({ ...input, content: "字".repeat(2001) }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      publishUserMoment({ ...input, media: [image, image, image, image] }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      publishUserMoment({
        ...input,
        content: "文字",
        clientRequestId: "invented",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      editPersonaMoment("partner", "post-1", {
        ...input,
        content: "文字",
        version: 0,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("增量刷新只传已读修订号且拒绝返回无关帖子", async () => {
    mocks.request.mockResolvedValue({ data: [] });
    const signal = new AbortController().signal;
    expect(
      await getMomentUpdates(["post-1", "post-2"], signal, [2, 7]),
    ).toEqual([]);
    const url = new URL(mocks.request.mock.calls[0]?.[0], "https://app.test");
    expect(url.searchParams.get("ids")).toBe("post-1,post-2");
    expect(url.searchParams.get("revisions")).toBe("2,7");
    expect(mocks.request.mock.calls[0]?.[1].signal).toBe(signal);
    mocks.request.mockResolvedValue({
      data: [{ ...post, id: "foreign-post" }],
    });
    await expect(getMomentUpdates(["post-1"])).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
  });
  it("新动态同步携带固定的新帖边界、续传游标和已知修订，并传递中止信号", async () => {
    const data = {
      items: [{ ...post, id: "post-new" }],
      nextCursor: "resume",
      updated: [{ ...post, revision: 3 }],
      deletedIds: ["post-2"],
    };
    mocks.request.mockResolvedValue({ data });
    const signal = new AbortController().signal;
    expect(
      await getMomentSync(
        {
          personaId: "partner",
          after: "latest-seen",
          cursor: "backlog-page",
          ids: ["post-1", "post-2"],
          revisions: [2, 7],
        },
        signal,
      ),
    ).toEqual(data);
    const url = new URL(mocks.request.mock.calls[0]?.[0], "https://app.test");
    expect(url.pathname).toBe("/me/moments/posts/sync");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      personaId: "partner",
      after: "latest-seen",
      cursor: "backlog-page",
      ids: "post-1,post-2",
      revisions: "2,7",
      limit: "50",
    });
    expect(mocks.request.mock.calls[0]?.[1].signal).toBe(signal);
  });
  it("详情页同步仅请求已有帖互动，禁止混入新帖和新帖分页游标", async () => {
    const empty = { items: [], nextCursor: null, updated: [], deletedIds: [] };
    mocks.request.mockResolvedValue({ data: empty });
    expect(
      await getMomentSync({
        ids: ["post-1"],
        revisions: [1],
        updatesOnly: true,
      }),
    ).toEqual(empty);
    expect(
      new URL(
        mocks.request.mock.calls[0]?.[0],
        "https://app.test",
      ).searchParams.get("updatesOnly"),
    ).toBe("true");
    for (const result of [
      { ...empty, items: [post] },
      { ...empty, nextCursor: "irrelevant" },
    ]) {
      mocks.request.mockResolvedValueOnce({ data: result });
      await expect(
        getMomentSync({ ids: ["post-1"], updatesOnly: true }),
      ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    }
  });
  it("新动态同步拒绝无关更新、删除、伙伴数据或冲突结果", async () => {
    const empty = { items: [], nextCursor: null, updated: [], deletedIds: [] };
    const invalidResponses = [
      { ...empty, updated: [{ ...post, id: "unrequested" }] },
      { ...empty, deletedIds: ["unrequested"] },
      { ...empty, updated: [post], deletedIds: ["post-1"] },
      { ...empty, items: [{ ...post, personaId: "different-persona" }] },
      { ...empty, updated: [{ ...post, personaId: "different-persona" }] },
      { ...empty, nextCursor: 1 },
    ];
    for (const data of invalidResponses) {
      mocks.request.mockResolvedValueOnce({ data });
      await expect(
        getMomentSync({
          personaId: "partner",
          ids: ["post-1"],
          revisions: [1],
        }),
      ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    }
  });
  it("非法同步修订或重复过量id在请求前失败", () => {
    for (const options of [
      { ids: ["post-1", "post-1"] },
      { ids: Array.from({ length: 51 }, (_, index) => `post-${index}`) },
      { ids: ["post-1"], revisions: [] },
      { ids: ["post-1"], revisions: [-1] },
      { ids: ["post-1"], revisions: [1.5] },
      { ids: ["post-1"], revisions: [Number.MAX_SAFE_INTEGER + 1] },
    ])
      expect(() => getMomentSync(options)).toThrow();
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("账号切换后不采用旧账号尚未返回的同步内容", async () => {
    const pending = deferred<{ data: unknown }>();
    mocks.request.mockReturnValueOnce(pending.promise);
    const work = getMomentSync({ ids: ["post-1"], revisions: [1] });
    const rejected = expect(work).rejects.toMatchObject({
      code: "SESSION_CHANGED",
    });
    mocks.state.accessToken = "different";
    pending.resolve({
      data: { items: [], nextCursor: null, updated: [post], deletedIds: [] },
    });
    await rejected;
  });
  it("写入等待期间切换令牌不会采纳旧账号的动态结果", async () => {
    const pending = deferred<{ data: unknown }>();
    mocks.request.mockReturnValue(pending.promise);
    const work = publishUserMoment({
      content: "文字",
      media: [],
      clientRequestId: writeId,
    });
    const result = expect(work).rejects.toMatchObject({
      code: "SESSION_CHANGED",
    });
    mocks.state.accessToken = "different";
    pending.resolve({ data: { ...post, author: "user", personaId: "" } });
    await result;
  });
});
