import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import type { AiConnection, Conversation, Message } from "../src/data/models";
import { seedTestPersonas } from "./fixtures/personas";
import { credentials } from "../src/core/security/credentials";
import { DATA_REPLACEMENT_KEY } from "../src/core/security/runtime";
import {
  cancelAll,
  chatRuntime,
  deleteMessage,
  getEphemeralMessages,
  getLiveMessages,
  retryMessage,
  sendMessage,
} from "../src/core/network/chat";

const conversation: Conversation = {
  id: "chat",
  kind: "private",
  title: "会话",
  personaId: "persona-stella",
  createdAt: 10,
  lastMessageAt: 10,
};
const message = (id: string, createdAt: number): Message => ({
  id,
  conversationId: conversation.id,
  senderType: "user",
  content: id,
  status: "sent",
  createdAt,
});
const response = (content = "回复") =>
  new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
    { headers: { "Content-Type": "text/event-stream" } },
  );
async function configure() {
  const connection: AiConnection = {
    id: "connection",
    providerType: "openai",
    displayName: "测试",
    baseUrl: "https://example.test/v1",
    apiKeyRef: "ref",
    defaultModel: "test-model",
    enabled: true,
    requestTimeoutMs: 120000,
    maxRetries: 0,
    createdAt: 1,
    updatedAt: 1,
  };
  await repository.saveConnection(connection);
  const persona = (await db.personas.get("persona-stella"))!;
  await repository.savePersona({ ...persona, connectionId: connection.id });
  await credentials.set(connection.apiKeyRef, "test-key");
}

beforeEach(async () => {
  cancelAll();
  credentials.lock();
  localStorage.clear();
  await db.delete();
  await db.open();
  await repository.initialize();
  await seedTestPersonas();
  await repository.createConversation(conversation);
});
afterAll(async () => {
  cancelAll();
  credentials.lock();
  await db.delete();
  vi.unstubAllGlobals();
});

describe("单条消息删除", () => {
  it("只删除选中的消息并重新计算列表时间和预览，保留会话元数据", async () => {
    await repository.saveMessages([
      message("first", 11),
      message("middle", 12),
      message("latest", 13),
    ]);
    await repository.setConversationPinned(conversation.id, true);
    await repository.markConversationUnread(conversation.id, true);
    const pinnedAt = (await db.conversations.get(conversation.id))!.pinnedAt;
    expect(await deleteMessage(conversation.id, "middle")).toBe(true);
    expect(
      (await repository.messages(conversation.id)).map((item) => item.id),
    ).toEqual(["first", "latest"]);
    expect((await db.conversations.get(conversation.id))!.lastMessageAt).toBe(
      13,
    );
    expect(await deleteMessage(conversation.id, "latest")).toBe(true);
    expect(await db.conversations.get(conversation.id)).toMatchObject({
      lastMessageAt: 11,
      pinnedAt,
      unread: true,
    });
    expect(await repository.conversationPreviews([conversation.id])).toEqual({
      chat: "first",
    });
    expect(await deleteMessage(conversation.id, "first")).toBe(true);
    expect((await db.conversations.get(conversation.id))!.lastMessageAt).toBe(
      conversation.createdAt,
    );
    expect(await repository.conversationPreviews([conversation.id])).toEqual({
      chat: "",
    });
    expect(await deleteMessage(conversation.id, "first")).toBe(false);
  });

  it("按会话限制删除，缺失和其他会话的消息不会被误删", async () => {
    await repository.createConversation({
      ...conversation,
      id: "other",
      personaId: "persona-researcher",
    });
    await repository.saveMessages([
      message("own", 11),
      { ...message("foreign", 12), conversationId: "other" },
    ]);
    expect(await deleteMessage(conversation.id, "foreign")).toBe(false);
    expect(await deleteMessage("missing", "own")).toBe(false);
    expect(await db.messages.count()).toBe(2);
  });

  it("同一时间戳按消息 ID 保持确定的最后预览", async () => {
    await repository.saveMessages([
      message("a", 20),
      message("b", 20),
      message("c", 20),
    ]);
    await deleteMessage(conversation.id, "c");
    expect(await repository.conversationPreviews([conversation.id])).toEqual({
      chat: "b",
    });
    expect((await db.conversations.get(conversation.id))!.lastMessageAt).toBe(
      20,
    );
  });

  it("删除原问题保留引用快照和明确回复关联，备份恢复后重试不会错用其他问题", async () => {
    const answer: Message = {
      ...message("answer", 13),
      senderType: "assistant",
      senderPersonaId: "persona-stella",
      promptMessageId: "original",
      replyTo: { messageId: "original", senderName: "我", content: "原问题" },
    };
    await repository.saveMessages([
      message("older", 11),
      { ...message("original", 12), content: "原问题" },
      answer,
    ]);
    await deleteMessage(conversation.id, "original");
    await repository.importData(await repository.exportData());
    const restored = (await db.messages.get(answer.id))!;
    expect(restored.promptMessageId).toBe("original");
    expect(restored.replyTo).toEqual(answer.replyTo);
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(retryMessage(conversation, restored)).rejects.toMatchObject({
      code: "CONFIGURATION",
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("数据替换期间拒绝删除且不改变消息", async () => {
    await repository.saveMessage(message("kept", 11));
    await db.settings.put({
      key: DATA_REPLACEMENT_KEY,
      value: Date.now() + 60000,
    });
    await expect(deleteMessage(conversation.id, "kept")).rejects.toMatchObject({
      code: "DATA_REPLACING",
    });
    expect(await db.messages.get("kept")).toBeDefined();
  });

  it("其他页面持有的会话生成租约会阻止删除，过期后允许删除", async () => {
    await repository.saveMessage(message("kept", 11));
    const key = "runtime:job:foreign";
    const lease = {
      kind: "chat",
      resourceId: conversation.id,
      owner: "foreign",
      expiresAt: Date.now() + 60000,
    };
    await db.settings.put({ key, value: lease });
    await expect(deleteMessage(conversation.id, "kept")).rejects.toMatchObject({
      code: "BUSY",
    });
    expect(await db.messages.get("kept")).toBeDefined();
    await db.settings.put({
      key,
      value: { ...lease, expiresAt: Date.now() - 1 },
    });
    expect(await deleteMessage(conversation.id, "kept")).toBe(true);
  });

  it.each(["pending", "running"] as const)(
    "%s 定时任务仍在写入时拒绝删除，不更改运行记录",
    async (status) => {
      await repository.saveMessage(message("kept", 11));
      const run = {
        id: "run",
        scheduleId: "task",
        conversationId: conversation.id,
        scheduledFor: 10,
        startedAt: 10,
        status,
        leaseExpiresAt: Date.now() + 60000,
      };
      await db.schedule_runs.put(run);
      await expect(
        deleteMessage(conversation.id, "kept"),
      ).rejects.toMatchObject({ code: "BUSY" });
      expect(await db.schedule_runs.get(run.id)).toEqual(run);
      expect(await db.messages.get("kept")).toBeDefined();
    },
  );

  it("删除关闭历史后的内存消息，后续请求不会重新带入已删除内容", async () => {
    await configure();
    await repository.saveMessage(message("saved", 11));
    await repository.setSettings({ historyEnabled: false });
    const requests: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        requests.push(String(init.body));
        return response();
      }),
    );
    await sendMessage(conversation, "删除这句内存问题");
    const prompt = getEphemeralMessages(conversation.id).find(
      (item) => item.senderType === "user",
    )!;
    const revision = chatRuntime.revision;
    expect(await deleteMessage(conversation.id, prompt.id)).toBe(true);
    expect(chatRuntime.revision).toBeGreaterThan(revision);
    expect(
      getEphemeralMessages(conversation.id).some(
        (item) => item.id === prompt.id,
      ),
    ).toBe(false);
    expect(await db.messages.get("saved")).toBeDefined();
    await sendMessage(conversation, "下一句");
    expect(requests.at(-1)).not.toContain("删除这句内存问题");
    expect(await deleteMessage(conversation.id, prompt.id)).toBe(false);
  });

  it("当前流式生成期间拒绝删除，完成后可以删除且没有旧快照复活", async () => {
    await configure();
    let finish!: (result: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      ),
    );
    const pending = sendMessage(conversation, "问题");
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    const live = getLiveMessages(conversation.id)!;
    const selected = live.find((item) => item.senderType === "assistant")!;
    await expect(
      deleteMessage(conversation.id, selected.id),
    ).rejects.toMatchObject({ code: "BUSY" });
    expect(await db.messages.get(selected.id)).toBeDefined();
    finish(response());
    await pending;
    expect(getLiveMessages(conversation.id)).toBeUndefined();
    expect(await deleteMessage(conversation.id, selected.id)).toBe(true);
    expect(await db.messages.get(selected.id)).toBeUndefined();
    expect(
      (await repository.messages(conversation.id)).map(
        (item) => item.senderType,
      ),
    ).toEqual(["user"]);
  });
});
