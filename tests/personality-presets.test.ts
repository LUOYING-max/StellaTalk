import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  personalities,
  PERSONALITY_CATEGORIES,
} from "../src/data/personalities";

describe("基础性格角色库", () => {
  it("保留原7个ID并收录15个女频角色，分类和ID均有效", () => {
    expect(
      personalities
        .filter((preset) => preset.audience === "male")
        .map((preset) => preset.id),
    ).toEqual([
      "youyou",
      "yuanyuan",
      "dangdang",
      "tangtang",
      "yeye",
      "longlong",
      "xixi",
    ]);
    expect(
      personalities.filter((preset) => preset.audience === "female"),
    ).toHaveLength(15);
    expect(new Set(personalities.map((preset) => preset.id)).size).toBe(22);
    for (const preset of personalities) {
      expect(
        PERSONALITY_CATEGORIES.some((item) => item.id === preset.category),
      ).toBe(true);
      expect(preset.temperature).toBeGreaterThanOrEqual(0);
      expect(preset.temperature).toBeLessThanOrEqual(2);
      expect(preset.systemPrompt).not.toContain("\uFFFD");
    }
  });

  it("全部女频TXT按原文装载，包含人物、对话和开场设定", () => {
    const directory = resolve("src/assets/personalities/female");
    const files = readdirSync(directory)
      .filter((name) => name.endsWith(".txt"))
      .sort();
    const presets = personalities.filter(
      (preset) => preset.audience === "female",
    );
    expect(files).toHaveLength(15);
    for (const [index, file] of files.entries()) {
      const original = readFileSync(join(directory, file), "utf8");
      expect(presets[index]!.systemPrompt).toBe(original);
      for (const section of [
        "〔你的设定〕",
        "〔我的设定〕",
        "〔对话设定〕",
        "〔现在剧情〕",
      ])
        expect(original).toContain(section);
      expect(original.length).toBeGreaterThan(1200);
    }
    expect(presets.at(-1)!.systemPrompt).toContain("全程清水");
    expect(presets.at(-1)!.systemPrompt).toContain("不推进身体关系");
  });
});
