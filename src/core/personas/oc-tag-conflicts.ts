import { getOcTag, type OcTagDefinition } from "../../data/oc-tags";

export interface OcTagConflict {
  tags: readonly [OcTagDefinition, OcTagDefinition];
  reason: string;
}

// Only explicit differences in the supplied definitions are surfaced. This is
// guidance for the writer, not a claim to understand arbitrary character prose.
const DIFFERENT_TENDENCIES: readonly (readonly [string, string, string])[] = [
  ["personality-older", "personality-younger", "同一关系中的年龄定位不同。"],
  [
    "personality-scheming",
    "personality-natural-dark",
    "有意盘算与无心捉弄的动机不同。",
  ],
  [
    "personality-energetic",
    "personality-melancholic",
    "积极外放与长期低落的日常状态不同。",
  ],
  [
    "personality-energetic",
    "personality-jaded",
    "主动热情与厌倦投入的日常状态不同。",
  ],
  [
    "personality-queen",
    "personality-timid",
    "习惯主导与不敢反驳的处事方式不同。",
  ],
  [
    "personality-frivolous",
    "personality-devoted",
    "不交付真心与专一追随的关系倾向不同。",
  ],
  ["dere-deredere", "dere-cold", "直白表达心意与长期隐藏好感的方式不同。"],
  ["dere-deredere", "dere-hidden", "主动表露与极深隐藏好感的方式不同。"],
  ["dere-deredere", "dere-proud-cold", "主动亲近与几乎不软化的表达不同。"],
];

export function findOcTagConflicts(ids: readonly string[]): OcTagConflict[] {
  const selected = new Set(ids);
  return DIFFERENT_TENDENCIES.flatMap(([first, second, reason]) => {
    if (!selected.has(first) || !selected.has(second)) return [];
    const a = getOcTag(first);
    const b = getOcTag(second);
    return a && b ? [{ tags: [a, b] as const, reason }] : [];
  });
}
