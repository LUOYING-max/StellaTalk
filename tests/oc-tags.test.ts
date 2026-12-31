import { describe, expect, it } from "vitest";
import {
  OC_TAG_CATEGORIES,
  OC_TAG_INTERPRETATION_RULES,
  OC_TAGS,
  getOcTag,
} from "../src/data/oc-tags";
import {
  selectedOcTagIds,
  stripOcTagBlock,
  updateOcTagSelection,
} from "../src/core/personas/oc-tag-prompt";
import { findOcTagConflicts } from "../src/core/personas/oc-tag-conflicts";
import {
  exportPersonaDocument,
  parseMemoryDocument,
} from "../src/core/memory/document";

describe("OC 标签库原始定义", () => {
  it("包含四类、全部原始条目与明确命名的幻想分支，ID 唯一", () => {
    expect(OC_TAG_CATEGORIES.map((category) => category.id)).toEqual([
      "personality",
      "dere",
      "anthropomorphic",
      "fantasy",
    ]);
    expect(
      OC_TAGS.filter((tag) => tag.category === "personality"),
    ).toHaveLength(41);
    expect(OC_TAGS.filter((tag) => tag.category === "dere")).toHaveLength(11);
    expect(
      OC_TAGS.filter((tag) => tag.category === "anthropomorphic"),
    ).toHaveLength(28);
    expect(OC_TAGS.filter((tag) => tag.category === "fantasy")).toHaveLength(
      44,
    );
    expect(new Set(OC_TAGS.map((tag) => tag.id)).size).toBe(OC_TAGS.length);
    expect(OC_TAGS.every((tag) => tag.name && tag.description)).toBe(true);
    expect(getOcTag("not-a-tag")).toBeUndefined();
  });

  it("区分三无/酷娇、腹黑/天然黑、重力系/病娇等定义", () => {
    expect(getOcTag("personality-sanwu")?.description).toContain(
      "不等于没有情绪",
    );
    expect(getOcTag("dere-kuudere")?.description).toContain("≠三无");
    expect(getOcTag("personality-scheming")?.description).toContain("≠天然黑");
    expect(getOcTag("personality-natural-dark")?.description).toContain(
      "没有算计的想法",
    );
    expect(getOcTag("personality-heavy-affection")?.description).toContain(
      "≠病娇",
    );
    expect(getOcTag("dere-hidden")?.description).toContain("≠傲娇");
    expect(getOcTag("personality-amaenbou")?.name).toBe("甘えん坊（撒娇鬼）");
  });

  it("28 种兽塑保留五维人格，赤狐轻咬是关系表达而非生理本能", () => {
    const beastTags = OC_TAGS.filter(
      (tag) => tag.category === "anthropomorphic",
    );
    for (const tag of beastTags) {
      expect(Object.keys(tag.facets ?? {})).toEqual([
        "surface",
        "charm",
        "jealousy",
        "shadow",
        "flaw",
      ]);
      for (const value of Object.values(tag.facets ?? {})) {
        expect(value.length).toBeGreaterThan(0);
        expect(tag.description).toContain(value);
      }
    }
    expect(getOcTag("anthropomorphic-red-fox")?.facets?.charm).toBe(
      "会撩、会撒娇、懂分寸、很会拿捏人心；表达亲近的方式是带着分寸的轻咬，属于主权宣示",
    );
    expect(getOcTag("anthropomorphic-whale")?.facets?.flaw).toContain(
      "典型重力系",
    );
  });

  it("幻想条目保留原始世界观用语，规则明确限定人格解读", () => {
    expect(getOcTag("fantasy-elf-sea")?.description).toContain("离不开盐水");
    expect(getOcTag("fantasy-elf-forest")?.name).toBe("林精灵（木精灵）");
    expect(getOcTag("fantasy-elf-dark")?.name).toBe("暗精灵（地底精灵）");
    expect(getOcTag("fantasy-elf-high")?.name).toBe("高精灵（上古精灵）");
    expect(getOcTag("fantasy-fire-dragon-girl")?.description).toContain(
      "未单独规定",
    );
    expect(getOcTag("fantasy-puppy-girl")?.description).toContain("未单独规定");
    expect(OC_TAG_INTERPRETATION_RULES).toContain("禁止翻译成动物生理习性");
    expect(OC_TAG_INTERPRETATION_RULES).toContain("默认按人格气质隐喻理解");
    expect(OC_TAG_INTERPRETATION_RULES).toContain(
      "身份事实、关系、经历和既有记忆",
    );
    expect(OC_TAG_INTERPRETATION_RULES).toContain("具体情境");
  });
});

describe("OC 标签提示词编译与安全往返", () => {
  const selected = [
    "personality-sanwu",
    "anthropomorphic-red-fox",
    "fantasy-elf-sea",
  ];

  it.each(["", "原有人格", "# 自己的角色\n\n正文\n", " 原文空格 \r\n\r\n"])(
    "添加和清除标签逐字保留原正文 %j",
    (base) => {
      const prompt = updateOcTagSelection(base, selected);
      expect(selectedOcTagIds(prompt)).toEqual(selected);
      expect(stripOcTagBlock(prompt)).toBe(base);
      expect(updateOcTagSelection(prompt, [])).toBe(base);
      expect(updateOcTagSelection(prompt, selected)).toBe(prompt);
    },
  );

  it("只编译所选完整定义和规则，不注入未选标签或整库", () => {
    const prompt = updateOcTagSelection("角色事实：我们是家人。", selected);
    expect(prompt).toContain(OC_TAG_INTERPRETATION_RULES);
    for (const id of selected)
      expect(prompt).toContain(getOcTag(id)!.description);
    expect(prompt).not.toContain("### 白兔人格");
    expect(prompt).not.toContain("### 病娇");
    expect(prompt).toContain("角色事实：我们是家人。");
    expect(prompt).toContain("表层：聪明灵动");
    expect(prompt).toContain("隐藏阴暗：心机很深");
    expect(prompt).toContain("人格缺陷：过度精明");
  });

  it("只选择明确映射的幻想分支也携带对应五维人格，未定义分支不脑补", () => {
    const prompt = updateOcTagSelection("", ["fantasy-red-fox-girl"]);
    expect(selectedOcTagIds(prompt)).toEqual(["fantasy-red-fox-girl"]);
    expect(prompt).toContain(getOcTag("anthropomorphic-red-fox")!.description);
    expect(prompt).not.toContain("对应银狐人格的五维定义");
    const undefinedBranch = updateOcTagSelection("", [
      "fantasy-fire-dragon-girl",
    ]);
    expect(undefinedBranch).toContain("未单独规定此分支的额外人格");
    expect(undefinedBranch).not.toContain("暴躁");
  });

  it("过滤未知/重复/非法 ID 并按库顺序生成稳定内容", () => {
    const prompt = updateOcTagSelection("原文", [
      "fantasy-elf-sea",
      "unknown",
      "personality-sanwu",
      "personality-sanwu",
      "__proto__",
      null as unknown as string,
    ]);
    expect(selectedOcTagIds(prompt)).toEqual([
      "personality-sanwu",
      "fantasy-elf-sea",
    ]);
    expect(prompt).toBe(
      updateOcTagSelection("原文", ["personality-sanwu", "fantasy-elf-sea"]),
    );
    expect(updateOcTagSelection("原文", ["unknown"])).toBe("原文");
  });

  it("切换选择只替换受管理段落，不重复追加或改动正文", () => {
    const first = updateOcTagSelection("自己写的性格\n", selected);
    const next = updateOcTagSelection(first, ["dere-kuudere"]);
    expect(stripOcTagBlock(next)).toBe("自己写的性格\n");
    expect(selectedOcTagIds(next)).toEqual(["dere-kuudere"]);
    expect(next.match(/stellatalk:oc-tags:v2:start/g)).toHaveLength(1);
    expect(next).not.toContain("### 赤狐人格");
  });

  it.each([
    "## OC 标签与人格解释\n这是我自己写的正文。",
    "<!-- stellatalk:oc-tags:v1:start -->\n未完成的标签导入",
    "<!-- stellatalk:oc-tags:v3:start -->\n未来版本内容\n<!-- stellatalk:oc-tags:v3:end -->",
    "正文里提到 <!-- stellatalk:oc-tags:v1:start --> 不应删除。",
  ])("相似标题、残缺或未知版本保持普通原文 %j", (original) => {
    expect(selectedOcTagIds(original)).toEqual([]);
    expect(stripOcTagBlock(original)).toBe(original);
    expect(updateOcTagSelection(original, [])).toBe(original);
    expect(
      stripOcTagBlock(updateOcTagSelection(original, ["personality-sanwu"])),
    ).toBe(original);
  });

  it("人工改动内容、非法元数据或后续正文不会被当成可删除的标签段落", () => {
    const canonical = updateOcTagSelection("原文", selected);
    const variants = [
      canonical.replace("三无｜", "自定义三无｜"),
      canonical.replace('["personality-sanwu",', '["unknown",'),
      canonical.replace(
        '["personality-sanwu",',
        '["personality-sanwu","personality-sanwu",',
      ),
      canonical.replace('["personality-sanwu",', "[null,"),
      canonical.replace(
        '["personality-sanwu",',
        '[{"id":"personality-sanwu"},',
      ),
      canonical.replace("selection [", "selection {"),
      `${canonical}\n后续自己的正文`,
      canonical.replace("<!-- stellatalk:oc-tags:v2:end -->", ""),
    ];
    for (const text of variants) {
      expect(selectedOcTagIds(text)).toEqual([]);
      expect(stripOcTagBlock(text)).toBe(text);
      expect(updateOcTagSelection(text, [])).toBe(text);
    }
  });

  it("性格与记忆 JSON 导入导出无需新字段即可保留标签与完整定义", () => {
    const systemPrompt = updateOcTagSelection("角色正文", selected);
    const exported = exportPersonaDocument({
      id: "oc-test",
      name: "测试角色",
      avatar: "✦",
      description: "本地角色",
      systemPrompt,
      memory: "真实记忆",
      connectionId: "",
      model: "",
      temperature: 0.7,
      maxOutputTokens: 2048,
      memoryEnabled: true,
      createdAt: 1,
      updatedAt: 1,
    });
    const parsed = parseMemoryDocument(exported, "角色.json");
    expect(parsed.kind).toBe("persona");
    if (parsed.kind === "persona") {
      expect(parsed.document.systemPrompt).toBe(systemPrompt);
      expect(parsed.document.memory).toBe("真实记忆");
      expect(selectedOcTagIds(parsed.document.systemPrompt)).toEqual(selected);
    }
  });

  it("基础人格的明确性格、表达与边界优先，标签只补充未定义部分", () => {
    const prompt = updateOcTagSelection("我沉静温柔，不主动挑衅。", [
      "personality-bratty",
    ]);
    expect(stripOcTagBlock(prompt)).toBe("我沉静温柔，不主动挑衅。");
    expect(prompt).toContain("基础人格优先");
    expect(prompt).toContain("标签与正文冲突时遵循正文");
    expect(prompt).toContain("正文未规定时保持克制");
  });

  it("旧 v1 文档仍可识别、清除并迁移，人工改过的旧块不删除", () => {
    const legacy = [
      "原始性格\n\n<!-- stellatalk:oc-tags:v1:start -->",
      '<!-- stellatalk:oc-tags:v1:selection ["personality-sanwu"] -->',
      "## OC 标签与人格解释",
      OC_TAG_INTERPRETATION_RULES,
      `### 三无｜性格标签\n${getOcTag("personality-sanwu")!.description}`,
      "<!-- stellatalk:oc-tags:v1:end -->",
    ].join("\n\n");
    expect(selectedOcTagIds(legacy)).toEqual(["personality-sanwu"]);
    expect(stripOcTagBlock(legacy)).toBe("原始性格");
    expect(updateOcTagSelection(legacy, [])).toBe("原始性格");
    const upgraded = updateOcTagSelection(legacy, ["personality-sanwu"]);
    expect(upgraded).toContain("stellatalk:oc-tags:v2:start");
    expect(upgraded).not.toContain("stellatalk:oc-tags:v1:");
    expect(stripOcTagBlock(upgraded)).toBe("原始性格");
    const changed = legacy.replace("三无｜", "自写的三无｜");
    expect(stripOcTagBlock(changed)).toBe(changed);
    expect(selectedOcTagIds(changed)).toEqual([]);
  });

  it("全选编译也不超过现有性格文本限制", () => {
    const prompt = updateOcTagSelection(
      "角色正文",
      OC_TAGS.map((tag) => tag.id),
    );
    expect(selectedOcTagIds(prompt)).toHaveLength(OC_TAGS.length);
    expect(prompt.length).toBeLessThanOrEqual(100000);
  });
});

describe("OC 标签组合提示", () => {
  it("只提示定义中明确相反的倾向，不修改原选择或禁止组合", () => {
    const ids = [
      "personality-older",
      "personality-younger",
      "personality-older",
      "unknown",
    ];
    const original = [...ids];
    const conflicts = findOcTagConflicts(ids);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.tags.map((tag) => tag.name)).toEqual(["年上", "年下"]);
    expect(ids).toEqual(original);
    expect(findOcTagConflicts(["personality-older"])).toEqual([]);
  });

  it("不把不同定义、隐藏层次或同一人格的幻想分支误判为冲突", () => {
    expect(
      findOcTagConflicts([
        "personality-sanwu",
        "dere-kuudere",
        "personality-heavy-affection",
        "dere-yandere",
        "anthropomorphic-red-fox",
        "fantasy-red-fox-girl",
      ]),
    ).toEqual([]);
  });
});
