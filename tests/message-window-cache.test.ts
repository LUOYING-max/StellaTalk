import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StellaDatabase } from "../src/data/db";
import type { Message } from "../src/data/models";
import {
  peekMessageWindow,
  readMessagePage,
} from "../src/data/message-window-cache";

let database: StellaDatabase;
let serial = 0;
const message = (number: number, conversationId = "chat"): Message => ({
  id: `message-${String(number).padStart(4, "0")}`,
  conversationId,
  senderType: "assistant",
  content: `消息 ${number}`,
  status: "sent",
  createdAt: number,
});
beforeEach(async () => {
  database = new StellaDatabase(`message-window-test-${++serial}`);
  await database.open();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await database.delete();
});

function reader(target = database) {
  const query = vi.fn(
    async (
      id: string,
      before: Pick<Message, "id" | "createdAt"> | undefined,
      limit: number,
    ) => {
      const rows = await target.messages
        .where("conversationId")
        .equals(id)
        .toArray();
      return rows
        .filter(
          (row) =>
            !before ||
            row.createdAt < before.createdAt ||
            (row.createdAt === before.createdAt && row.id < before.id),
        )
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
        .slice(-limit);
    },
  );
  return {
    query,
    read: (
      id = "chat",
      before?: Pick<Message, "id" | "createdAt">,
      limit = 50,
    ) =>
      readMessagePage(target, id, before, limit, () =>
        query(id, before, limit),
      ),
  };
}

describe("会话历史窗口懒加载", () => {
  it("已缓存记录改时间后重建连续分页，不能夹带更早记录或跳过历史", async () => {
    await database.messages.bulkAdd(
      Array.from({ length: 80 }, (_, i) => message(i + 1)),
    );
    const source = reader();
    await source.read();
    await database.messages.update(message(80).id, { createdAt: 1 });
    const latest = await source.read();
    expect(latest).toHaveLength(50);
    expect(latest[0]?.createdAt).toBe(30);
    expect(latest.at(-1)?.createdAt).toBe(79);
    expect(latest.some((row) => row.id === message(80).id)).toBe(false);
    const older = await source.read("chat", latest[0]);
    expect(older).toHaveLength(30);
    expect(new Set([...older, ...latest].map((row) => row.id)).size).toBe(80);
  });

  it.each(["incoming", "delete"])(
    "不同分页并发时迟到的旧页不能覆盖已提交的变更（%s）",
    async (change) => {
      await database.messages.bulkAdd(
        Array.from({ length: 80 }, (_, i) => message(i + 1)),
      );
      const source = reader();
      await source.read();
      let release!: () => void;
      let started!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const reading = new Promise<void>((resolve) => {
        started = resolve;
      });
      const original = source.query.getMockImplementation()!;
      source.query.mockImplementationOnce(async (...args) => {
        const oldPage = await original(...args);
        started();
        await gate;
        return oldPage;
      });
      const delayed = source.read("chat", undefined, 100);
      await reading;
      if (change === "incoming") await database.messages.add(message(81));
      else await database.messages.delete(message(80).id);
      await source.read();
      release();
      const result = await delayed;
      if (change === "incoming") {
        expect(result.at(-1)?.id).toBe(message(81).id);
        expect(peekMessageWindow(database, "chat")?.messages.at(-1)?.id).toBe(
          message(81).id,
        );
      } else {
        expect(result.some((row) => row.id === message(80).id)).toBe(false);
        expect(
          peekMessageWindow(database, "chat")?.messages.some(
            (row) => row.id === message(80).id,
          ),
        ).toBe(false);
      }
    },
  );

  it("事务内读取能看到尚未提交的自身写入，回滚后外部缓存保持原样", async () => {
    await database.messages.add(message(1));
    const source = reader();
    await source.read();
    await expect(
      database.transaction("rw", database.messages, async () => {
        await database.messages.add(message(2));
        expect(await source.read()).toHaveLength(2);
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(await source.read()).toEqual([message(1)]);
  });

  it("首次按页读取，重复进入直接复用本地窗口，不重读历史", async () => {
    await database.messages.bulkAdd(
      Array.from({ length: 80 }, (_, i) => message(i + 1)),
    );
    const source = reader();
    const first = await source.read();
    expect(first).toHaveLength(50);
    expect(first[0]?.createdAt).toBe(31);
    expect(peekMessageWindow(database, "chat")?.messages).toEqual(first);
    expect(await source.read()).toEqual(first);
    expect(await source.read()).toEqual(first);
    expect(source.query).toHaveBeenCalledTimes(1);
  });

  it("新来信只读取变更的消息ID，合并后不重查已有历史", async () => {
    await database.messages.bulkAdd([message(1), message(2)]);
    const source = reader();
    await source.read();
    const changed = vi.spyOn(database.messages, "bulkGet");
    await database.messages.add(message(3));
    expect((await source.read()).map((row) => row.id)).toEqual([
      message(1).id,
      message(2).id,
      message(3).id,
    ]);
    expect(changed).toHaveBeenCalledExactlyOnceWith([message(3).id]);
    expect(source.query).toHaveBeenCalledTimes(1);
  });

  it("流式内容、状态和删除都增量更新，删除记录不会重新出现", async () => {
    await database.messages.bulkAdd([message(1), message(2)]);
    const source = reader();
    await source.read();
    await database.messages.update(message(2).id, {
      content: "最终回复",
      status: "failed",
    });
    expect((await source.read())[1]).toMatchObject({
      content: "最终回复",
      status: "failed",
    });
    await database.messages.delete(message(1).id);
    expect((await source.read()).map((row) => row.content)).toEqual([
      "最终回复",
    ]);
    expect((await source.read()).map((row) => row.content)).toEqual([
      "最终回复",
    ]);
    expect(source.query).toHaveBeenCalledTimes(1);
  });

  it("更早历史仅在请求时加载，并保留已经展开的连续页", async () => {
    await database.messages.bulkAdd(
      Array.from({ length: 80 }, (_, i) => message(i + 1)),
    );
    const source = reader();
    const latest = await source.read();
    expect(source.query).toHaveBeenCalledTimes(1);
    const older = await source.read("chat", latest[0]);
    expect(older).toHaveLength(30);
    expect(peekMessageWindow(database, "chat")?.messages).toHaveLength(80);
    expect(await source.read("chat", undefined, 80)).toHaveLength(80);
    expect(await source.read("chat", latest[0])).toEqual(older);
    expect(source.query).toHaveBeenCalledTimes(2);
  });

  it("同毫秒的新消息按ID稳定合并，不丢失、不重复", async () => {
    await database.messages.add(message(1));
    const source = reader();
    await source.read();
    await database.messages.add({ ...message(2), createdAt: 1 });
    expect((await source.read()).map((row) => row.id)).toEqual([
      message(1).id,
      message(2).id,
    ]);
    expect(source.query).toHaveBeenCalledTimes(1);
  });

  it("其他会话的来信不串入当前会话，也不触发历史重查", async () => {
    await database.messages.add(message(1));
    const source = reader();
    await source.read();
    await database.messages.add(message(2, "other-chat"));
    expect(await source.read()).toEqual([message(1)]);
    expect(source.query).toHaveBeenCalledTimes(1);
  });

  it("事务回滚不污染已缓存的消息", async () => {
    await database.messages.add(message(1));
    const source = reader();
    await source.read();
    await expect(
      database.transaction("rw", database.messages, async () => {
        await database.messages.add(message(2));
        await database.messages.delete(message(1).id);
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(await source.read()).toEqual([message(1)]);
    expect(source.query).toHaveBeenCalledTimes(1);
  });

  it("不同账号数据库即使使用相同会话ID也独立缓存", async () => {
    await database.messages.add(message(1));
    const first = reader();
    await first.read();
    const other = new StellaDatabase(`message-window-other-${serial}`);
    try {
      await other.open();
      await other.messages.add({ ...message(1), content: "另一账号的消息" });
      const second = reader(other);
      expect((await second.read())[0]?.content).toBe("另一账号的消息");
      expect((await first.read())[0]?.content).toBe("消息 1");
    } finally {
      await other.delete();
    }
  });

  it("清空和批量替换历史会使旧窗口失效", async () => {
    await database.messages.bulkAdd([message(1), message(2)]);
    const source = reader();
    await source.read();
    await database.messages.clear();
    expect(await source.read()).toEqual([]);
    await database.messages.bulkAdd([message(3), message(4)]);
    expect((await source.read()).map((row) => row.createdAt)).toEqual([3, 4]);
  });

  it("返回的数据副本不会被界面编辑污染缓存", async () => {
    await database.messages.add({
      ...message(1),
      replyTo: { messageId: "quoted", senderName: "我", content: "引用原文" },
    });
    const source = reader();
    const rows = await source.read();
    rows[0]!.replyTo!.content = "改写";
    const peek = peekMessageWindow(database, "chat")!;
    peek.messages[0]!.content = "也改写";
    expect((await source.read())[0]).toMatchObject({
      content: "消息 1",
      replyTo: { content: "引用原文" },
    });
  });

  it("并发的首次读取合并为一次请求，失败后可重试", async () => {
    await database.messages.add(message(1));
    const load = vi.fn().mockRejectedValueOnce(new Error("读取失败"));
    await expect(
      readMessagePage(database, "chat", undefined, 50, load),
    ).rejects.toThrow("读取失败");
    load.mockImplementation(() => database.messages.toArray());
    const [first, second] = await Promise.all([
      readMessagePage(database, "chat", undefined, 50, load),
      readMessagePage(database, "chat", undefined, 50, load),
    ]);
    expect(first).toEqual(second);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("内存窗口有限，但单次大分页仍返回完整结果", async () => {
    await database.messages.bulkAdd(
      Array.from({ length: 700 }, (_, i) => message(i + 1)),
    );
    const source = reader();
    expect(await source.read("chat", undefined, 700)).toHaveLength(700);
    expect(peekMessageWindow(database, "chat")?.messages).toHaveLength(500);
    expect(peekMessageWindow(database, "chat")?.complete).toBe(false);
    for (let i = 0; i < 12; i++) await source.read(`other-${i}`);
    expect(peekMessageWindow(database, "chat")).toBeUndefined();
  });
});
