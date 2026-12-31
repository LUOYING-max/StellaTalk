import { describe, expect, it } from "vitest";
import {
  appendDailyMemory,
  dailyMemoryForChat,
  hasDailyMemory,
  memoryEditorText,
  mergeDailyMemoryUpdates,
} from "../src/core/memory/daily-text";

describe("每日记忆的可编辑正文", () => {
  it("隐藏内部归档边界，保留日期、正文、手动文本和普通Markdown注释", () => {
    const manual = "用户偏好\n<!-- 用户自己留下的备注 -->";
    const first = appendDailyMemory(manual, "2026-11-10", "- 一起讨论了旅行。");
    const raw = appendDailyMemory(first, "2026-11-11", "- 约好周末散步。");
    expect(memoryEditorText(raw)).toBe(
      `${manual}\n\n### 2026-11-10 · 相处记忆\n- 一起讨论了旅行。\n\n### 2026-11-11 · 相处记忆\n- 约好周末散步。`,
    );
    expect(memoryEditorText(raw.replace(/\n/g, "\r\n"))).not.toContain(
      "stellatalk:daily-memory",
    );
  });

  it("编辑后的普通日期标题仍可去重，新增日期可继续追加", () => {
    const raw = appendDailyMemory("手动记忆", "2026-11-10", "- 原本的计划。");
    const edited = memoryEditorText(raw).replace(
      "原本的计划",
      "用户修正过的约定",
    );
    expect(hasDailyMemory(edited, "2026-11-10")).toBe(true);
    expect(appendDailyMemory(edited, "2026-11-10", "不应再次追加")).toBe(
      edited,
    );
    const next = appendDailyMemory(edited, "2026-11-11", "- 新的一天。");
    expect(next).toContain("用户修正过的约定");
    expect(hasDailyMemory(next, "2026-11-11")).toBe(true);
    expect(memoryEditorText(next).match(/2026-11-10 · 相处记忆/g)).toHaveLength(
      1,
    );
  });

  it("混合新旧格式合并只补新日期，不恢复主动删除或改写的旧正文", () => {
    const original = appendDailyMemory(
      "旧偏好",
      "2026-11-10",
      "- 原来的经历。",
    );
    const current = appendDailyMemory(
      original,
      "2026-11-11",
      "- 刚写入的经历。",
    );
    const edited = "新偏好\n\n### 2026-11-10 · 相处记忆\n- 手动修正的经历。";
    const result = memoryEditorText(
      mergeDailyMemoryUpdates(original, edited, current),
    );
    expect(result).toContain("手动修正的经历");
    expect(result).toContain("刚写入的经历");
    expect(result).not.toContain("原来的经历");
    expect(result).not.toContain("旧偏好");
    expect(result.match(/2026-11-10 · 相处记忆/g)).toHaveLength(1);
    expect(result.match(/2026-11-11 · 相处记忆/g)).toHaveLength(1);
    const deleted = mergeDailyMemoryUpdates(original, "只保留新偏好", current);
    expect(deleted).not.toContain("2026-11-10");
    expect(deleted).toContain("2026-11-11");
  });

  it("新的普通日期块与带边界的日期块可按顺序合并，重复保存不增加正文", () => {
    const plain = "### 2026-11-10 · 相处记忆\n- 第一日。";
    const current = appendDailyMemory(plain, "2026-11-11", "- 第二日。");
    const merged = mergeDailyMemoryUpdates("", "用户偏好", current);
    const clean = memoryEditorText(merged);
    expect(clean).toBe(
      "用户偏好\n\n### 2026-11-10 · 相处记忆\n- 第一日。\n\n### 2026-11-11 · 相处记忆\n- 第二日。",
    );
    expect(mergeDailyMemoryUpdates("", clean, current)).toBe(clean);
    expect(
      mergeDailyMemoryUpdates(current, "用户主动删除所有日期", current),
    ).toBe("用户主动删除所有日期");
  });
});

describe("普通聊天的每日记忆选取", () => {
  const now = new Date(2026, 10, 23, 12);
  const manual = "用户自己写的称呼偏好。";
  const older = appendDailyMemory(
    manual,
    "2026-11-13",
    "- 看过蓝鲸纪录片。\n- 约好一起去海洋馆。\n- 已完成修伞计划。\n- 那天更换了地毯。",
  );
  const memory = appendDailyMemory(
    appendDailyMemory(older, "2026-11-18", "- 临时买了一支钢笔。"),
    "2026-11-19",
    "- 开始看一本漫画。",
  );

  it("保留手写、旧约定和最近四个完整自然日，普通聊天省略无关旧摘要", () => {
    const { standing, recalled } = dailyMemoryForChat(memory, ["晚上好"], now);
    expect(standing).toContain(manual);
    expect(standing).toContain("约好一起去海洋馆");
    expect(standing).toContain("开始看一本漫画");
    expect(standing).not.toMatch(/钢笔|蓝鲸|地毯|修伞/);
    expect(recalled).toBe("");
    expect(memory).toContain("临时买了一支钢笔");
  });

  it("使用当前日期引用和最近的话题找回旧段落", () => {
    const byDate = dailyMemoryForChat(memory, ["我们11月13号做过什么？"], now);
    expect(byDate.recalled).toContain("蓝鲸纪录片");
    expect(byDate.recalled).toContain("更换了地毯");
    const byTopic = dailyMemoryForChat(
      memory,
      ["上次那个呢？", "刚才说的蓝鲸纪录片很有趣。"],
      now,
    );
    expect(byTopic.recalled).toContain("蓝鲸纪录片");
    expect(byTopic.recalled).not.toContain("地毯");
    expect(dailyMemoryForChat(memory, ["12月13号？"], now).recalled).toBe("");
  });

  it("兼容编辑器保存的无标记日期及其后的手写记忆", () => {
    const edited =
      memoryEditorText(memory) + "\n\n### 置顶记忆\n用户手写的原文。";
    const result = dailyMemoryForChat(edited.replace(/\n/g, "\r\n"), [], now);
    expect(result.standing).toContain("用户手写的原文");
    expect(result.standing).not.toContain("蓝鲸纪录片");
  });
});
