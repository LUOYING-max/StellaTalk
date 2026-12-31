import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { webcrypto } from "node:crypto";
import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { credentials } from "../src/core/security/credentials";
import {
  cancelAll,
  sendMessage,
  stopGeneration,
  getLiveMessages,
  chatRuntime,
  retryMessage,
} from "../src/core/network/chat";
import {
  confirmToolExecution,
  isToolConfirmationPending,
} from "../src/core/agent/confirmation";
import { validateRecord } from "../src/data/repositories/validation";
import * as webpage from "../src/core/agent/webpage";
import * as mcp from "../src/core/agent/mcp";
import * as agentTools from "../src/core/agent/tools";
import {
  loadBuiltinMediaManifest,
  type BuiltinMediaManifest,
} from "../src/core/media/builtin-packs";
import type {
  AiConnection,
  Persona,
  ToolCall,
  ToolExecution,
} from "../src/data/models";

vi.mock("../src/core/platform/notifications", () => ({
  getSystemNotificationPermission: vi.fn(async () => "granted"),
  requestSystemNotificationPermission: vi.fn(async () => "granted"),
}));
vi.mock("../src/core/platform/task-background-permission", () => ({
  ensureTaskBackgroundPermission: vi.fn(async (current: () => boolean) =>
    current(),
  ),
}));
vi.mock("../src/core/platform/native-tasks", () => ({
  isNativeTaskPlatform: () => false,
  syncNativeTasks: vi.fn(async () => true),
}));
const connection: AiConnection = {
  id: "agent-connection",
  providerType: "openai",
  displayName: "测试",
  baseUrl: "https://model.test/v1",
  apiKeyRef: "agent-key",
  defaultModel: "tool-model",
  enabled: true,
  requestTimeoutMs: 120_000,
  maxRetries: 0,
  createdAt: 1,
  updatedAt: 1,
};
const persona: Persona = {
  id: "agent-persona",
  name: "伙伴",
  avatar: "星",
  description: "",
  systemPrompt: "保持伙伴的语气。",
  memory: "用户喜欢蓝色。\n用户喜欢散步。",
  connectionId: connection.id,
  model: "tool-model",
  temperature: 0.7,
  maxOutputTokens: 1024,
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 1,
  agent: {
    enabled: true,
    tools: ["read_memory", "search_chat_history", "create_reminder"],
    maxToolCalls: 3,
  },
};
function response(content: string, calls: ToolCall[] = [], cacheHit?: number) {
  const message = {
    content,
    ...(calls.length
      ? {
          tool_calls: calls.map((call) => ({
            id: call.id,
            type: "function",
            function: { name: call.name, arguments: call.arguments },
          })),
        }
      : {}),
  };
  return new Response(
    JSON.stringify({
      choices: [
        { message, finish_reason: calls.length ? "tool_calls" : "stop" },
      ],
      usage: {
        prompt_tokens: 10,
        completion_tokens: 20,
        ...(cacheHit === undefined
          ? {}
          : {
              prompt_cache_hit_tokens: cacheHit,
              prompt_cache_miss_tokens: 10 - cacheHit,
            }),
      },
    }),
    {
      headers: { "Content-Type": "application/json" },
    },
  );
}
const call = (name: string, args: Record<string, unknown>): ToolCall => ({
  id: "call-1",
  name,
  arguments: JSON.stringify(args),
});
async function conversation() {
  return repository.createConversation({
    id: "agent-chat",
    kind: "private",
    personaId: persona.id,
    title: "伙伴",
    createdAt: 1,
    lastMessageAt: 1,
  });
}
async function pendingExecution(): Promise<ToolExecution> {
  await vi.waitFor(() =>
    expect(
      getLiveMessages("agent-chat")?.at(-1)?.toolExecutions?.at(-1)?.status,
    ).toBe("awaiting_confirmation"),
  );
  return getLiveMessages("agent-chat")!.at(-1)!.toolExecutions!.at(-1)!;
}
beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  cancelAll();
  credentials.lock();
  localStorage.clear();
  await db.delete();
  await db.open();
  await repository.initialize();
  await repository.saveConnection(connection);
  await repository.savePersona(persona);
  await credentials.set(connection.apiKeyRef, "private-model-key");
});
afterAll(async () => {
  cancelAll();
  credentials.lock();
  await db.delete();
  vi.unstubAllGlobals();
});
afterEach(() => vi.restoreAllMocks());

describe("伙伴能力完整聊天流程", () => {
  const stickerPackId = "character-neon-chime";
  const builtinStickerId = `builtin:${stickerPackId}:hug`;
  const stickerPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const stickerManifest: BuiltinMediaManifest = {
    version: 1,
    packs: [{
      id: stickerPackId,
      name: "霓音",
      items: [{ id: "hug", kind: "sticker", name: "抱抱", tags: ["抱抱"], category: "情绪", url: `/media-packs/${stickerPackId}/stickers/hug.png` }],
    }],
  };

  async function builtinStickerChat(mode: "auto" | "fixed" | "local" = "auto") {
    await mediaTool();
    await repository.savePersona({
      ...persona,
      ...(mode === "fixed" ? { mediaPackIds: { sticker: stickerPackId } } : {}),
      ...(mode === "local" ? { mediaLibrary: [{ id: "local-hug", kind: "sticker" as const, name: "本机抱抱", url: `data:image/png;base64,${stickerPng}`, createdAt: 1 }] } : {}),
      agent: { enabled: true, tools: ["send_media"], maxToolCalls: 3 },
    });
    const chat = await conversation();
    await repository.setConversationPet(chat.id, "character-neon-chime");
    return (await db.conversations.get(chat.id))!;
  }

  async function builtinStickerFetch(model: (body: { tools?: { function: { name: string } }[]; messages: { role: string; content: string }[] }) => Promise<Response>) {
    const assets: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/media-packs/manifest.json"))
        return new Response(JSON.stringify(stickerManifest));
      if (url.includes("/media-packs/")) {
        assets.push(url);
        return new Response(Uint8Array.from(atob(stickerPng), (value) => value.charCodeAt(0)), { headers: { "Content-Type": "image/png" } });
      }
      return model(JSON.parse(String(init?.body)));
    }));
    await loadBuiltinMediaManifest(undefined, { force: true });
    return assets;
  }

  async function mediaTool() {
    const id = crypto.randomUUID();
    vi.spyOn(mcp, "mcpConfigurationVersion").mockReturnValue(
      parseInt(id.slice(0, 8), 16),
    );
    await repository.savePersona({
      ...persona,
      agent: { enabled: true, tools: [`mcp:${id}`], maxToolCalls: 3 },
    });
    vi.spyOn(mcp, "listMcpServers").mockResolvedValue([
      {
        id,
        name: "图片服务",
        enabled: true,
        hasToken: false,
        url: "https://mcp.example.test",
      },
    ]);
    vi.spyOn(mcp, "testMcpServer").mockResolvedValue([
      {
        serverId: id,
        serverName: "图片服务",
        name: "get_images",
        description: "查找图片与表情",
        inputSchema: { type: "object" },
        annotations: { readOnlyHint: true },
      },
    ]);
    vi.stubGlobal("Blob", NodeBlob);
    vi.stubGlobal("File", NodeFile);
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = 1;
        naturalHeight = 1;
        onload?: () => void;
        set src(_value: string) {
          queueMicrotask(() => this.onload?.());
        }
      },
    );
  }

  it.each([
    undefined,
    { enabled: false, tools: [], maxToolCalls: 3 },
    { enabled: true, tools: ["read_memory"], maxToolCalls: 5 },
    { enabled: true, tools: ["send_media"], maxToolCalls: 3 },
  ])("旧伙伴配置 %j 默认能发专属图片与GIF，纯图片回复持久保存并在重启后读取", async (agent) => {
    await mediaTool();
    const photo = { id: "own-photo", kind: "image" as const, name: "海边落日", url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", createdAt: 1 };
    const sticker = { id: "own-sticker", kind: "sticker" as const, name: "开心抱抱", url: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", createdAt: 1 };
    await repository.savePersona({ ...persona, mediaLibrary: [photo, sticker], agent });
    const bodies: { tools?: { function: { name: string; description: string } }[]; messages: unknown[] }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)); bodies.push(body);
      return bodies.length === 1
        ? response("", [call("send_media", { media_ids: [photo.id, sticker.id] })])
        : response("");
    }));
    await sendMessage(await conversation(), "给我一张落日照片，再来个开心表情");
    const answer = (await repository.messages("agent-chat")).at(-1)!;
    expect(answer.status).toBe("sent");
    expect(answer.content).toBe("");
    expect(answer.attachments?.map(({ kind, mimeType }) => [kind, mimeType])).toEqual([["image", "image/png"], ["sticker", "image/gif"]]);
    expect(bodies[0]!.tools?.[0]?.function.name).toBe("send_media");
    expect(JSON.stringify(bodies)).not.toContain(photo.url.split(",")[1]);
    expect(JSON.stringify(answer.toolExecutions)).not.toContain(sticker.url.split(",")[1]);
    expect(await db.media.count()).toBe(2);
    db.close(); await db.open();
    expect((await repository.messages("agent-chat")).at(-1)?.attachments).toEqual(answer.attachments);
  });

  it("真实表情附件保留，模型复述的内部占位标签不展示、不入库或污染下一轮", async () => {
    await mediaTool();
    const sticker = { id: "own-happy", kind: "sticker" as const, name: "开心", url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", createdAt: 1 };
    await repository.savePersona({ ...persona, mediaPackIds: {}, mediaLibrary: [sticker], agent: { enabled: true, tools: ["send_media"], maxToolCalls: 3 } });
    const bodies: { messages: { role: string; content: unknown }[] }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      if (bodies.length === 1) return response("", [call("send_media", { media_ids: [sticker.id] })]);
      return response(bodies.length === 2
        ? "喏，这张是笑的。\n[Image #1]\n[表情；未提供可供模型查看的表情内容]"
        : "希望你也开心。");
    }));
    const chat = await conversation();
    await sendMessage(chat, "给我一个开心表情");
    const answer = (await repository.messages(chat.id)).at(-1)!;
    expect(answer).toMatchObject({ status: "sent", content: "喏，这张是笑的。" });
    expect(answer.attachments).toEqual([expect.objectContaining({ kind: "sticker" })]);
    expect((await db.messages.get(answer.id))?.content).toBe("喏，这张是笑的。");
    // Already stored artifacts also disappear from the read projection and context.
    await db.messages.update(answer.id, { content: answer.content + "\n[Image #1]\n[表情；未提供可供模型查看的表情内容]" });
    expect((await repository.messages(chat.id)).at(-1)?.content).toBe(answer.content);
    await sendMessage(chat, "继续聊吧");
    const history = bodies[2]!.messages.filter((item) => item.role === "assistant");
    expect(JSON.stringify(history)).toContain("已发送1 张表情");
    expect(JSON.stringify(history)).not.toContain("Image #");
    expect(JSON.stringify(history)).not.toContain("未提供可供模型查看");
    expect(bodies[2]!.messages.find((item) => item.role === "system")?.content).toContain("不要在回复中复述");
    expect((await repository.messages(chat.id)).at(-1)?.status).toBe("sent");
  });

  it("模型只有图片占位符且没有真实附件时提示重试，不展示空白成功回复", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response("[Image #1]\n[表情；未提供可供模型查看的表情内容]")));
    await sendMessage(await conversation(), "你好");
    const answer = (await repository.messages("agent-chat")).at(-1)!;
    expect(answer).toMatchObject({ status: "failed", errorCode: "EMPTY_RESPONSE", content: "" });
    expect(answer.attachments).toBeUndefined();
  });

  it("默认表情跟随当前会话角色，真实注册工具并保存自动表情附件", async () => {
    const chat = await builtinStickerChat();
    const bodies: Parameters<Parameters<typeof builtinStickerFetch>[0]>[0][] = [];
    const assets = await builtinStickerFetch(async (body) => {
      bodies.push(body);
      return bodies.length === 1
        ? response("", [call("send_media", { media_ids: [builtinStickerId] })])
        : response("给你一个抱抱。");
    });
    await sendMessage(chat, "给我一个抱抱表情");
    const answer = (await repository.messages(chat.id)).at(-1)!;
    expect(bodies[0]!.tools?.some((tool) => tool.function.name === "send_media")).toBe(true);
    expect(bodies[0]!.messages.find((message) => message.role === "system")?.content).toContain("你可以使用 send_media");
    expect(answer).toMatchObject({ status: "sent", content: "给你一个抱抱。" });
    expect(answer.attachments).toEqual([expect.objectContaining({ kind: "sticker", mimeType: "image/png" })]);
    expect(answer.toolExecutions?.[0]?.status).toBe("success");
    expect(assets).toEqual([expect.stringContaining(`/media-packs/${stickerPackId}/stickers/hug.png`)]);
    expect(JSON.stringify(bodies)).not.toContain(stickerPng);
    expect(await db.media.count()).toBe(1);
    expect((await db.personas.get(persona.id))?.mediaPackIds).toBeUndefined();
  });

  it("普通文字回复可主动配表情，连续回复保持节制且没有额外模型调用", async () => {
    const chat = await builtinStickerChat();
    let modelCalls = 0;
    const assets = await builtinStickerFetch(async () => {
      modelCalls++;
      return response("辛苦啦，先歇一小会儿吧。");
    });
    await sendMessage(chat, "今天真的好累，心里还有点委屈。");
    let answer = (await repository.messages(chat.id)).at(-1)!;
    expect(answer).toMatchObject({
      status: "sent",
      content: "辛苦啦，先歇一小会儿吧。",
      attachments: [expect.objectContaining({ kind: "sticker" })],
    });
    await sendMessage(chat, "想到这件事还是有点难过。");
    answer = (await repository.messages(chat.id)).at(-1)!;
    expect(answer.status).toBe("sent");
    expect(answer.attachments).toBeUndefined();
    expect(modelCalls).toBe(2);
    expect(assets).toHaveLength(1);
  });

  it("明确要求纯文字时不提供素材工具，也不自动补表情", async () => {
    const chat = await builtinStickerChat();
    let modelCalls = 0;
    const assets = await builtinStickerFetch(async (body) => {
      modelCalls++;
      expect(body.tools?.some((tool) => tool.function.name === "send_media")).not.toBe(true);
      return response("辛苦啦，先歇一小会儿吧。");
    });
    await sendMessage(chat, "今天好累，但别发任何表情，纯文字就好。");
    const answer = (await repository.messages(chat.id)).at(-1)!;
    expect(answer.status).toBe("sent");
    expect(answer.attachments).toBeUndefined();
    expect(modelCalls).toBe(1);
    expect(assets).toHaveLength(0);
  });

  it("聊到与回复一致的场景时从本机图库自然配图", async () => {
    const chat = await builtinStickerChat();
    await repository.savePersona({
      ...persona,
      mediaPackIds: {},
      mediaLibrary: [{
        id: "local-beach",
        kind: "image",
        name: "海边晚霞",
        tags: ["海边", "晚霞"],
        url: `data:image/png;base64,${stickerPng}`,
        createdAt: 1,
      }],
      agent: { enabled: true, tools: ["send_media"], maxToolCalls: 3 },
    });
    const fetcher = vi.fn(async () => response("海边看晚霞，应该很舒服。"));
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(chat, "今天去海边看了晚霞。");
    const answer = (await repository.messages(chat.id)).at(-1)!;
    expect(answer.status).toBe("sent");
    expect(answer.attachments).toEqual([expect.objectContaining({ kind: "image" })]);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("自动配图素材暂时不可用时保留完整文字回复", async () => {
    const chat = await builtinStickerChat();
    const fetcher = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith("/media-packs/manifest.json"))
        return new Response(JSON.stringify(stickerManifest));
      if (url.includes("/media-packs/")) return new Response(null, { status: 503 });
      return response("辛苦啦，先歇一小会儿吧。");
    });
    vi.stubGlobal("fetch", fetcher);
    await loadBuiltinMediaManifest(undefined, { force: true });
    await sendMessage(chat, "今天真的好累。");
    const answer = (await repository.messages(chat.id)).at(-1)!;
    expect(answer).toMatchObject({
      status: "sent",
      content: "辛苦啦，先歇一小会儿吧。",
    });
    expect(answer.attachments).toBeUndefined();
    expect(fetcher.mock.calls.some(([url]) => url.endsWith("/stickers/hug.png"))).toBe(true);
    expect(await db.media.count()).toBe(0);
  });

  it("自动表情工具成功后等待模型时切换宠物，旧表情和回复不再发布", async () => {
    const chat = await builtinStickerChat();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let modelCalls = 0;
    await builtinStickerFetch(async () => {
      if (++modelCalls === 1) return response("", [call("send_media", { media_ids: [builtinStickerId] })]);
      await gate;
      return response("旧角色给你一个抱抱。");
    });
    const sending = sendMessage(chat, "给我一个抱抱表情");
    await vi.waitFor(() => expect(modelCalls).toBe(2));
    expect(getLiveMessages(chat.id)?.at(-1)?.toolExecutions?.[0]?.status).toBe("success");
    await repository.setConversationPet(chat.id, "character-snowbell");
    release();
    await sending;
    const answer = (await repository.messages(chat.id)).at(-1)!;
    expect(answer).toMatchObject({ status: "cancelled", errorCode: "CANCELLED", content: "" });
    expect(answer.attachments).toBeUndefined();
    expect(await db.media.count()).toBe(0);
  });

  it("自动表情已暂存后切换宠物，最终取消并清理孤立媒体", async () => {
    const chat = await builtinStickerChat();
    let modelCalls = 0;
    await builtinStickerFetch(async () => ++modelCalls === 1
      ? response("", [call("send_media", { media_ids: [builtinStickerId] })])
      : response("给你一个抱抱。"));
    const saveMedia = repository.saveMedia.bind(repository);
    const saved = vi.spyOn(repository, "saveMedia").mockImplementation(async (...args) => {
      const attachment = await saveMedia(...args);
      await repository.setConversationPet(chat.id, "character-snowbell");
      return attachment;
    });
    await sendMessage(chat, "给我一个抱抱表情");
    expect(saved).toHaveBeenCalledOnce();
    const answer = (await repository.messages(chat.id)).at(-1)!;
    expect(answer).toMatchObject({ status: "cancelled", content: "" });
    expect(answer.attachments).toBeUndefined();
    expect(await db.media.count()).toBe(0);
  });

  it.each(["fixed", "local"] as const)("%s 表情发送后切换宠物仍正常保存附件", async (mode) => {
    const chat = await builtinStickerChat(mode);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let modelCalls = 0;
    await builtinStickerFetch(async () => {
      if (++modelCalls === 1) return response("", [call("send_media", { media_ids: [mode === "local" ? "local-hug" : builtinStickerId] })]);
      await gate;
      return response("给你一个抱抱。");
    });
    const sending = sendMessage(chat, "给我一个抱抱表情");
    await vi.waitFor(() => expect(modelCalls).toBe(2));
    await repository.setConversationPet(chat.id, "character-snowbell");
    release();
    await sending;
    const answer = (await repository.messages(chat.id)).at(-1)!;
    expect(answer).toMatchObject({ status: "sent", content: "给你一个抱抱。" });
    expect(answer.attachments).toEqual([expect.objectContaining({ kind: "sticker" })]);
    expect(await db.media.count()).toBe(1);
  });

  it.each([true, false])("发图明确关闭后有无本机素材（%s）都不注册或提示默认角色发图", async (hasLocalMedia) => {
    const photo = { id: "own-photo", kind: "image" as const, name: "海边落日", url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", createdAt: 1 };
    await repository.savePersona({
      ...persona,
      ...(hasLocalMedia ? { mediaLibrary: [photo] } : {}),
      agent: { enabled: true, tools: ["read_memory"], mediaExplicitlyDisabled: true, maxToolCalls: 3 },
    });
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) => response("你好。"));
    vi.stubGlobal("fetch", fetcher);
    const chat = await conversation();
    await repository.setConversationPet(chat.id, "character-neon-chime");
    await sendMessage((await db.conversations.get(chat.id))!, "你好");
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(body.tools.map((tool: { function: { name: string } }) => tool.function.name)).toEqual(["read_memory"]);
    expect(JSON.stringify(body.messages)).not.toContain("send_media");
    expect((await repository.messages("agent-chat")).at(-1)?.attachments).toBeUndefined();
  });

  it("MCP标准图片和JSON链接表情完整转为持久附件，二进制不进入后续模型和执行卡", async () => {
    await mediaTool();
    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const gif = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    vi.spyOn(mcp, "callMcpTool").mockResolvedValue({
      isError: false,
      content: [
        { type: "image", mimeType: "image/png", data: png },
        {
          type: "text",
          text: JSON.stringify({
            stickerUrl: "https://images.example.test/happy.gif",
          }),
        },
      ],
    });
    vi.spyOn(mcp, "fetchMcpImage").mockResolvedValue({
      mimeType: "image/gif",
      data: gif,
    });
    const bodies: {
      tools?: { function: { name: string } }[];
      messages: { role: string; content: string }[];
    }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        return bodies.length === 1
          ? response("", [call(body.tools[0].function.name, {})])
          : response("给你一张图片和一个开心表情。");
      }),
    );
    await sendMessage(await conversation(), "给我图片和一个开心表情");
    const answer = (await repository.messages("agent-chat")).at(-1)!;
    expect(answer.status).toBe("sent");
    expect(
      answer.attachments?.map((attachment) => [
        attachment.kind,
        attachment.mimeType,
      ]),
    ).toEqual([
      ["image", "image/png"],
      ["sticker", "image/gif"],
    ]);
    expect(await db.media.count()).toBe(2);
    expect(JSON.stringify(bodies[1])).not.toContain(png);
    expect(JSON.stringify(bodies[1])).not.toContain(gif);
    expect(JSON.stringify(answer.toolExecutions)).not.toContain(png);
    expect(answer.toolExecutions?.[0]?.status).toBe("success");
    db.close();
    await db.open();
    expect(
      (await repository.messages("agent-chat")).at(-1)?.attachments,
    ).toEqual(answer.attachments);
  });

  it("MCP下载时停止，迟到的图片不落库或追加到取消的回复", async () => {
    await mediaTool();
    vi.spyOn(mcp, "callMcpTool").mockResolvedValue({
      isError: false,
      content: [{ type: "image", url: "https://images.example.test/a.png" }],
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetcher = vi
      .spyOn(mcp, "fetchMcpImage")
      .mockImplementation(async () => {
        await gate;
        return { mimeType: "image/png", data: "iVBORw0KGgo=" };
      });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        return response("", [call(body.tools[0].function.name, {})]);
      }),
    );
    const sending = sendMessage(await conversation(), "给我图片");
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    stopGeneration("agent-chat");
    release();
    await sending;
    expect(await db.media.count()).toBe(0);
    const answer = (await repository.messages("agent-chat")).at(-1)!;
    expect(answer.status).toBe("cancelled");
    expect(answer.attachments).toBeUndefined();
  });

  it("密集流式片段合并刷新且最终文字完整，空usage片段不触发重复渲染", async () => {
    await repository.savePersona({
      ...persona,
      agent: {
        enabled: false,
        explicitlyDisabled: true,
        tools: [],
        maxToolCalls: 3,
      },
    });
    const chunks = Array.from(
      { length: 500 },
      () => 'data: {"choices":[{"delta":{"content":"字"}}]}\n\n',
    ).join("");
    const fetcher = vi.fn(
      async () =>
        new Response(
          chunks +
            'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
          { headers: { "Content-Type": "text/event-stream" } },
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    const changed = vi.fn();
    window.addEventListener("stellatalk:changed", changed);
    try {
      await sendMessage(await conversation(), "说一段话");
      expect((await repository.messages("agent-chat")).at(-1)?.content).toBe(
        "字".repeat(500),
      );
      expect(changed.mock.calls.length).toBeLessThan(30);
    } finally {
      window.removeEventListener("stellatalk:changed", changed);
    }
  });

  it("工具完成后回复失败，手动重试复用结果且不重新开放工具", async () => {
    const bodies: {
      tools?: unknown;
      messages: { role: string; content: string }[];
    }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        if (bodies.length === 1)
          return response("", [call("read_memory", { query: "蓝色" })]);
        if (bodies.length === 2)
          return new Response(
            'data: {"choices":[{"delta":{"content":"回复中"}}]}\n\n',
            { headers: { "Content-Type": "text/event-stream" } },
          );
        return response("查到的记录是：你喜欢蓝色。");
      }),
    );
    const chat = await conversation();
    await sendMessage(chat, "查一下我的偏好");
    const failed = (await repository.messages(chat.id)).at(-1)!;
    expect(failed.status).toBe("failed");
    expect(failed.toolExecutions?.[0]?.status).toBe("success");
    await retryMessage(chat, failed);
    expect(bodies).toHaveLength(3);
    expect(bodies[2]!.tools).toBeUndefined();
    expect(bodies[2]!.messages.at(-1)?.content).toContain("用户喜欢蓝色。");
    expect((await repository.messages(chat.id)).at(-1)?.status).toBe("sent");
  });
  it("调用记忆工具后继续回复，保存真实记录并累计模型调用与用量", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return bodies.length === 1
          ? response("我查一下。", [call("read_memory", { query: "蓝色" })], 0)
          : response("你喜欢蓝色。 ", [], 8);
      }),
    );
    const chat = await conversation();
    await sendMessage(chat, "你记得我喜欢什么颜色吗？");
    expect(bodies).toHaveLength(2);
    const history = bodies[1]!.messages as { role: string; content: string }[];
    expect(history.find((message) => message.role === "tool")?.content).toBe(
      "用户喜欢蓝色。",
    );
    const messages = await repository.messages(chat.id);
    const answer = messages.at(-1)!;
    expect(answer.content).toContain("你喜欢蓝色");
    expect(answer.status).toBe("sent");
    expect(answer.toolExecutions).toEqual([
      expect.objectContaining({
        name: "read_memory",
        status: "success",
        summary: "用户喜欢蓝色。",
      }),
    ]);
    expect(answer.promptTokens).toBe(20);
    expect(answer.completionTokens).toBe(40);
    expect(answer.promptCacheHitTokens).toBe(8);
    expect(answer.promptCacheMissTokens).toBe(12);
    expect(chatRuntime.active[chat.id]).toBeUndefined();
  });

  it("关闭能力的旧伙伴保持普通聊天请求", async () => {
    await repository.savePersona({
      ...persona,
      agent: {
        enabled: false,
        tools: [],
        maxToolCalls: 3,
        explicitlyDisabled: true,
      },
    });
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) =>
      response("你好。"),
    );
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(await conversation(), "你好");
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(body.tools).toBeUndefined();
    expect(
      (await repository.messages("agent-chat")).at(-1)?.toolExecutions,
    ).toBeUndefined();
  });

  it.each([undefined, { enabled: false, tools: [], maxToolCalls: 3 }])(
    "旧伙伴配置 %j 无需MCP即可读取网页后继续回答",
    async (agent) => {
      await repository.savePersona({ ...persona, agent });
      const read = vi.spyOn(webpage, "readWebpage").mockResolvedValue({
        url: "https://example.com/article",
        title: "散步的好处",
        content: "短暂散步可以改善注意力。",
        truncated: false,
      });
      const servers = vi.spyOn(mcp, "listMcpServers");
      const bodies: {
        tools?: { function: { name: string } }[];
        messages: { role: string; content: string }[];
      }[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init: RequestInit) => {
          bodies.push(JSON.parse(String(init.body)));
          return bodies.length === 1
            ? response("我读一下这篇文章。", [
                call("read_webpage", { url: "https://example.com/article" }),
              ])
            : response("文章介绍了散步对注意力的帮助。");
        }),
      );
      await sendMessage(
        await conversation(),
        "帮我概括 https://example.com/article",
      );
      expect(servers).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledOnce();
      expect(
        bodies[0]!.tools!.some((tool) => tool.function.name === "read_webpage"),
      ).toBe(true);
      expect(
        bodies[1]!.messages.find((message) => message.role === "tool")?.content,
      ).toContain("改善注意力");
      const answer = (await repository.messages("agent-chat")).at(-1)!;
      expect(answer.status).toBe("sent");
      expect(answer.content).toContain("注意力");
      expect(answer.toolExecutions?.[0]).toMatchObject({
        name: "read_webpage",
        status: "success",
      });
    },
  );

  it("网页读取失败保留真实错误并交给模型回答", async () => {
    await repository.savePersona({ ...persona, agent: undefined });
    vi.spyOn(webpage, "readWebpage").mockRejectedValue(
      new Error("目标网页拒绝访问。"),
    );
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return bodies.length === 1
          ? response("", [
              call("read_webpage", { url: "https://example.com/article" }),
            ])
          : response("这个网页拒绝访问，暂时无法概括。");
      }),
    );
    await sendMessage(await conversation(), "读一下这个网页");
    expect(
      bodies[1]!.messages.find((message) => message.role === "tool")?.content,
    ).toContain("拒绝访问");
    expect(
      (await repository.messages("agent-chat")).at(-1)?.toolExecutions?.[0],
    ).toMatchObject({ status: "error", summary: "目标网页拒绝访问。" });
  });

  it("读取网页时停止会取消请求且不继续调用模型", async () => {
    await repository.savePersona({ ...persona, agent: undefined });
    const read = vi
      .spyOn(webpage, "readWebpage")
      .mockImplementation(
        async (_url, signal) =>
          new Promise((_resolve, reject) =>
            signal.addEventListener(
              "abort",
              () => reject(new Error("aborted")),
              { once: true },
            ),
          ),
      );
    const fetcher = vi.fn(async () =>
      response("", [
        call("read_webpage", { url: "https://example.com/article" }),
      ]),
    );
    vi.stubGlobal("fetch", fetcher);
    const operation = sendMessage(await conversation(), "读一下这个网页");
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    stopGeneration("agent-chat");
    await operation;
    expect(read.mock.calls[0]![1].aborted).toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(
      (await repository.messages("agent-chat")).at(-1)?.toolExecutions?.[0]
        ?.status,
    ).toBe("cancelled");
  });

  it("MCP服务失败时基础能力仍能完成本轮", async () => {
    await repository.savePersona({
      ...persona,
      agent: {
        enabled: true,
        tools: ["read_memory", "mcp:unavailable"],
        maxToolCalls: 3,
      },
    });
    vi.spyOn(mcp, "listMcpServers").mockRejectedValue(
      new Error("扩展服务离线"),
    );
    let requests = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        ++requests === 1
          ? response("", [call("read_memory", { query: "蓝色" })])
          : response("你喜欢蓝色。"),
      ),
    );
    await sendMessage(await conversation(), "我喜欢什么颜色？");
    expect((await repository.messages("agent-chat")).at(-1)).toMatchObject({
      status: "sent",
      content: "你喜欢蓝色。",
    });
  });

  it("旧记忆开关关闭时也可搜索当前会话，不读取其他会话", async () => {
    await repository.savePersona({ ...persona, memoryEnabled: false });
    const chat = await conversation();
    await db.messages.bulkPut([
      {
        id: "ours",
        conversationId: chat.id,
        senderType: "user",
        content: "暗号是星星",
        status: "sent",
        createdAt: 10,
      },
      {
        id: "other",
        conversationId: "other-chat",
        senderType: "user",
        content: "暗号是不能泄露的别人的内容",
        status: "sent",
        createdAt: 10,
      },
    ]);
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return bodies.length === 1
          ? response("", [call("search_chat_history", { query: "暗号" })])
          : response("暗号是星星。");
      }),
    );
    await sendMessage(chat, "找一下暗号");
    const result = bodies[1]!.messages.find(
      (message) => message.role === "tool",
    )!.content;
    expect(result).toContain("星星");
    expect(result).not.toContain("不能泄露");
  });

  it("创建提醒等待真实确认，批准后通过现有定时任务保存", async () => {
    const at = new Date(Date.now() + 3600_000).toISOString();
    let requests = 0;
    const fetcher = vi.fn(async () =>
      ++requests === 1
        ? response("", [
            call("create_reminder", {
              name: "喝水",
              text: "起来喝杯水",
              at,
              timezone: "Asia/Shanghai",
            }),
          ])
        : response("提醒已经安排好了。"),
    );
    vi.stubGlobal("fetch", fetcher);
    const operation = sendMessage(await conversation(), "一小时后提醒我喝水");
    const execution = await pendingExecution();
    expect(execution.summary).toContain("喝水");
    expect(await db.schedules.count()).toBe(0);
    expect(isToolConfirmationPending("agent-chat", execution.id)).toBe(true);
    expect(confirmToolExecution("wrong-chat", execution.id, true)).toBe(false);
    expect(confirmToolExecution("agent-chat", execution.id, true)).toBe(true);
    await operation;
    const schedules = await db.schedules.toArray();
    expect(schedules).toHaveLength(1);
    expect(schedules[0]).toMatchObject({
      name: "喝水",
      targetId: persona.id,
      enabled: true,
      notificationEnabled: true,
      nextRunAt: Date.parse(at),
    });
    expect(
      (await repository.messages("agent-chat")).at(-1)?.toolExecutions?.[0]
        ?.status,
    ).toBe("success");
    expect(confirmToolExecution("agent-chat", execution.id, true)).toBe(false);
  }, 15_000);

  it("拒绝提醒不落库，并将拒绝结果交回模型", async () => {
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return bodies.length === 1
          ? response("", [
              call("create_reminder", {
                name: "散步",
                text: "出去散步",
                at: new Date(Date.now() + 3600_000).toISOString(),
              }),
            ])
          : response("这次没有创建提醒。");
      }),
    );
    const operation = sendMessage(await conversation(), "提醒我散步");
    const execution = await pendingExecution();
    confirmToolExecution("agent-chat", execution.id, false);
    await operation;
    expect(await db.schedules.count()).toBe(0);
    expect(
      bodies[1]!.messages.find((message) => message.role === "tool")?.content,
    ).toContain("未执行");
    expect(
      (await repository.messages("agent-chat")).at(-1)?.toolExecutions?.[0]
        ?.status,
    ).toBe("rejected");
  });

  it("等待确认时停止，取消卡片并撤销可执行的确认", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        response("", [
          call("create_reminder", {
            name: "休息",
            text: "休息一下",
            at: new Date(Date.now() + 3600_000).toISOString(),
          }),
        ]),
      ),
    );
    const operation = sendMessage(await conversation(), "提醒我休息");
    const execution = await pendingExecution();
    stopGeneration("agent-chat");
    await operation;
    expect(await db.schedules.count()).toBe(0);
    expect(confirmToolExecution("agent-chat", execution.id, true)).toBe(false);
    const message = (await repository.messages("agent-chat")).at(-1)!;
    expect(message.status).toBe("cancelled");
    expect(message.toolExecutions?.[0]?.status).toBe("cancelled");
  });

  it.each([
    { name: "send_media", label: "发送图片或表情", phase: "正在回复" },
    { name: "read_memory", label: "读取伙伴记忆", phase: "读取伙伴记忆" },
  ])(
    "$name 调用时使用对应状态，专属发图不展示工具提示",
    async ({ name, label, phase }) => {
      vi.spyOn(agentTools, "collectAgentTools").mockResolvedValue([
        {
          definition: {
            name,
            description: "测试聊天状态展示。",
            parameters: { type: "object" },
          },
          label,
          execute: async () => ({ content: "操作已完成。" }),
        },
      ]);
      const phases: { status: string; phase: string | undefined }[] = [];
      const saveMessage = repository.saveMessage.bind(repository);
      vi.spyOn(repository, "saveMessage").mockImplementation(async (message) => {
        const execution = message.toolExecutions?.at(-1);
        if (execution)
          phases.push({
            status: execution.status,
            phase: chatRuntime.active[message.conversationId]?.phase,
          });
        return saveMessage(message);
      });
      let modelCalls = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          ++modelCalls === 1
            ? response("", [call(name, {})])
            : response("回复已完成。"),
        ),
      );
      await sendMessage(await conversation(), "和我聊聊");
      expect(phases).toContainEqual({ status: "running", phase });
      if (name === "send_media") {
        expect(phases).toContainEqual({ status: "success", phase: "正在回复" });
        expect(phases.some((entry) => entry.phase === label)).toBe(false);
      }
      expect(
        (await repository.messages("agent-chat")).at(-1)?.toolExecutions?.[0],
      ).toMatchObject({ name, status: "success" });
    },
  );

  it("新配置和工具记录可验证备份，拒绝越界配置", () => {
    expect(validateRecord<Persona>("personas", persona).agent).toEqual(
      persona.agent,
    );
    expect(() =>
      validateRecord("personas", {
        ...persona,
        agent: { ...persona.agent, tools: ["arbitrary_shell"] },
      }),
    ).toThrow();
    expect(() =>
      validateRecord("personas", {
        ...persona,
        agent: { ...persona.agent, maxToolCalls: 999 },
      }),
    ).toThrow();
  });
});
