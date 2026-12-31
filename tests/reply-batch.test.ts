// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ReplyBatch,
  REPLY_IDLE_MS,
  REPLY_MAX_WAIT_MS,
} from "../src/core/network/reply-batch";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-19T12:00:00Z"));
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("连续消息回复等待窗口", () => {
  it("首条已接收消息恰好等待 2 秒后开始一轮回复", async () => {
    const first = { id: "first" };
    const batch = new ReplyBatch(first);
    const settled = vi.fn();
    const pending = batch.take();
    void pending.then(settled);

    expect(REPLY_IDLE_MS).toBe(2_000);
    expect(batch.count).toBe(1);
    expect(batch.closed).toBe(false);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    await expect(pending).resolves.toBe(first);
    expect(settled).toHaveBeenCalledOnce();
    expect(batch.closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("接收后续消息会重置 2 秒等待并仅返回最后一条已接收消息", async () => {
    const batch = new ReplyBatch({ id: "first" });
    const latest = { id: "second" };
    const settled = vi.fn();
    const pending = batch.take();
    void pending.then(settled);

    await vi.advanceTimersByTimeAsync(1_500);
    batch.add(latest);
    expect(batch.count).toBe(2);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(settled).not.toHaveBeenCalled();
    expect(batch.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    await expect(pending).resolves.toBe(latest);
    expect(settled).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("输入活动可重置等待，但不会新增已接收消息或替换回复目标", async () => {
    const first = { id: "first" };
    const batch = new ReplyBatch(first);
    const settled = vi.fn();
    const pending = batch.take();
    void pending.then(settled);

    await vi.advanceTimersByTimeAsync(1_500);
    batch.touch();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(settled).not.toHaveBeenCalled();
    expect(batch.count).toBe(1);
    await vi.advanceTimersByTimeAsync(1);

    await expect(pending).resolves.toBe(first);
    expect(batch.count).toBe(1);
  });

  it.each(["accepted", "typing"] as const)(
    "连续 %s 活动始终不能延长首条消息起算的 8 秒硬上限",
    async (activity) => {
      const batch = new ReplyBatch("first");
      const startedAt = Date.now();
      const settled = vi.fn();
      const pending = batch.take();
      void pending.then(settled);
      const update = () => {
        if (activity === "accepted") batch.add(`accepted-${Date.now()}`);
        else batch.touch();
      };

      expect(REPLY_MAX_WAIT_MS).toBe(8_000);
      for (let index = 0; index < 5; index++) {
        await vi.advanceTimersByTimeAsync(1_500);
        expect(settled).not.toHaveBeenCalled();
        update();
      }
      await vi.advanceTimersByTimeAsync(499);
      update();
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);

      await expect(pending).resolves.toBe(
        activity === "accepted" ? `accepted-${startedAt + 7_999}` : "first",
      );
      expect(Date.now() - startedAt).toBe(8_000);
      expect(batch.count).toBe(activity === "accepted" ? 7 : 1);
      expect(batch.startedAt).toBe(startedAt);
      expect(batch.closed).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("等待上一轮结束时，稍后调用 take 只等待最新已接收消息剩余的空闲时间", async () => {
    const batch = new ReplyBatch("first");
    await vi.advanceTimersByTimeAsync(1_000);
    batch.add("second");
    await vi.advanceTimersByTimeAsync(1_999);
    expect(vi.getTimerCount()).toBe(0);

    const settled = vi.fn();
    const pending = batch.take();
    void pending.then(settled);
    expect(batch.closed).toBe(false);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    await expect(pending).resolves.toBe("second");
    expect(batch.closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("未调用 take 也从首条已接收消息起算硬上限，排队超时后立即可回复", async () => {
    const batch = new ReplyBatch("first");
    const startedAt = Date.now();
    await vi.advanceTimersByTimeAsync(7_500);
    batch.add("late accepted");
    await vi.advanceTimersByTimeAsync(501);
    expect(vi.getTimerCount()).toBe(0);

    await expect(batch.take()).resolves.toBe("late accepted");

    expect(Date.now() - startedAt).toBe(8_001);
    expect(batch.closed).toBe(true);
    expect(batch.count).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("等待中立即发送会清除计时器并马上返回最新已接收消息", async () => {
    const batch = new ReplyBatch("first");
    const startedAt = Date.now();
    const pending = batch.take();
    await vi.advanceTimersByTimeAsync(500);
    batch.add("second");
    batch.flush();

    await expect(pending).resolves.toBe("second");

    expect(Date.now() - startedAt).toBe(500);
    expect(batch.closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("上一轮尚未结束时选择立即发送，之后 take 不会再创建等待计时器", async () => {
    const batch = new ReplyBatch("first");
    batch.add("second");
    batch.flush();
    await vi.advanceTimersByTimeAsync(500);

    await expect(batch.take()).resolves.toBe("second");

    expect(batch.closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("取消等待会立即清除计时器并以 CANCELLED 拒绝当前 take", async () => {
    const batch = new ReplyBatch("first");
    const pending = batch.take();
    const rejected = expect(pending).rejects.toMatchObject({
      code: "CANCELLED",
    });
    await vi.advanceTimersByTimeAsync(500);
    expect(vi.getTimerCount()).toBe(1);

    batch.cancel();
    expect(batch.controller.signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    await rejected;

    expect(batch.closed).toBe(true);
    expect(() => batch.add("cancelled message")).toThrow(
      expect.objectContaining({ code: "CANCELLED" }),
    );
    expect(batch.count).toBe(1);
  });

  it("take 前取消也会拒绝，重复取消及输入不能重新启动等待", async () => {
    const batch = new ReplyBatch("first");
    batch.cancel();
    batch.cancel();
    batch.touch();
    expect(() => batch.add("cancelled message")).toThrow(
      expect.objectContaining({ code: "CANCELLED" }),
    );

    await expect(batch.take()).rejects.toMatchObject({ code: "CANCELLED" });

    expect(batch.closed).toBe(true);
    expect(batch.count).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("一轮已取走后不能再接收消息，过期输入活动不会重新创建计时器", async () => {
    const batch = new ReplyBatch("first");
    batch.flush();
    await expect(batch.take()).resolves.toBe("first");
    expect(batch.closed).toBe(true);

    expect(() => batch.add("late message")).toThrow(
      expect.objectContaining({ code: "CANCELLED" }),
    );
    batch.touch();

    expect(batch.count).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
