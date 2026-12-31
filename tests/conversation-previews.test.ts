import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { useWorkspaceStore } from "../src/stores/workspace";
import type { Message } from "../src/data/models";

const message = (
  id: string,
  conversationId: string,
  createdAt: number,
  content: string,
  extra: Partial<Message> = {},
): Message => ({
  id,
  conversationId,
  createdAt,
  content,
  senderType: "user",
  status: "sent",
  ...extra,
});

beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
  setActivePinia(createPinia());
});

afterAll(async () => {
  await db.delete();
});

describe("会话末条消息摘要", () => {
  it("AI回复失败不会进入列表摘要，内部诊断记录仍保留", async () => {
    await db.messages.bulkPut([
      message("last-user", "chat", 1, "发给你的消息"),
      message("failed-empty", "chat", 2, "", {
        senderType: "assistant",
        status: "failed",
        errorMessage: "回复失败，请重试",
      }),
      message("failed-partial", "chat", 3, "中断的回复", {
        senderType: "assistant",
        status: "failed",
        errorMessage: "连接中断",
      }),
      message("only-failure", "empty", 4, "", {
        senderType: "assistant",
        status: "failed",
        errorMessage: "回复失败",
      }),
    ]);
    expect(await repository.conversationPreviews(["chat", "empty"])).toEqual({
      chat: "发给你的消息",
      empty: "",
    });
    expect((await db.messages.get("failed-partial"))?.errorMessage).toBe(
      "连接中断",
    );
  });
  it("定时触发输入不会替换可见摘要，仅有隐藏输入的会话保持空摘要", async () => {
    await db.messages.bulkPut([
      message("reply", "chat", 1, "上一次可见回复", {
        senderType: "assistant",
      }),
      message("task-prompt", "chat", 2, "不应显示的定时任务提示词", {
        hidden: true,
      }),
      message("only-prompt", "hidden-only", 3, "仅供模型执行的指令", {
        hidden: true,
      }),
    ]);
    expect(
      await repository.conversationPreviews(["chat", "hidden-only"]),
    ).toEqual({
      chat: "上一次可见回复",
      "hidden-only": "",
    });
  });

  it("每个会话只读取最新一条，同一时间按消息 ID 排序且不混入其他会话", async () => {
    await db.messages.bulkPut([
      ...Array.from({ length: 80 }, (_, index) =>
        message(`old-${index}`, "private", index, "历史正文"),
      ),
      message("same-a", "private", 100, "较早的同时间消息"),
      message("same-z", "private", 100, "最后一条\n完整原文"),
      message("failed", "group", 200, "", {
        status: "failed",
        errorMessage: "连接已中断，请重试。",
      }),
      message("unrelated", "other", 1000, "其他会话的消息"),
    ]);
    const readIds: string[] = [];
    const recordRead = (value: Message) => {
      readIds.push(value.id);
      return value;
    };
    db.messages.hook("reading", recordRead);
    try {
      expect(
        await repository.conversationPreviews(["private", "group", "empty"]),
      ).toEqual({
        private: "最后一条\n完整原文",
        group: "连接已中断，请重试。",
        empty: "",
      });
      expect(readIds.sort()).toEqual(["failed", "same-z"]);
    } finally {
      db.messages.hook("reading").unsubscribe(recordRead);
    }
  });

  it("refresh 更新真实内容并清除已删除会话的摘要，空回复不制造占位内容", async () => {
    await repository.initialize();
    await db.conversations.bulkPut(
      ["chat", "empty"].map((id) => ({
        id,
        kind: "private" as const,
        title: id,
        createdAt: 1,
        lastMessageAt: 1,
      })),
    );
    await db.messages.put(
      message("partial", "chat", 2, "保留收到的部分回复", {
        status: "failed",
        errorMessage: "连接中断",
      }),
    );
    const store = useWorkspaceStore();
    await store.refresh();
    expect(store.conversationPreviews).toEqual({
      chat: "保留收到的部分回复",
      empty: "",
    });
    await db.messages.put(
      message("stream", "chat", 3, "", { status: "streaming" }),
    );
    await store.refresh();
    expect(store.conversationPreviews.chat).toBe("");
    await repository.deleteConversation("chat");
    await store.refresh();
    expect(store.conversationPreviews).toEqual({ empty: "" });
  });
});
