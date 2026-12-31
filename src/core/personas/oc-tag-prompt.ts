import {
  OC_TAG_CATEGORIES,
  OC_TAG_INTERPRETATION_RULES,
  OC_TAGS,
  getOcTag,
  type OcTagDefinition,
} from "../../data/oc-tags";

type BlockVersion = "v1" | "v2";
const CURRENT_VERSION: BlockVersion = "v2";
const SELECTION_SUFFIX = " -->";
const SEPARATOR = "\n\n";
const PERSONALITY_PRIORITY_RULE =
  "基础人格优先：角色正文中明确的性格、表达方式、价值观和边界优先于 OC 标签；标签只补充正文未规定的倾向。标签与正文冲突时遵循正文，不覆盖或重写基础人格。标签之间出现相反倾向时，优先采用正文明确的适用场景；正文未规定时保持克制，不自行虚构人格切换、关系变化或极端行为。";

function markers(version: BlockVersion) {
  return {
    start: `<!-- stellatalk:oc-tags:${version}:start -->`,
    end: `<!-- stellatalk:oc-tags:${version}:end -->`,
    selection: `<!-- stellatalk:oc-tags:${version}:selection `,
  };
}

function normalizedIds(ids: readonly string[]): string[] {
  const selected = new Set(ids.filter((id) => typeof id === "string"));
  return OC_TAGS.filter((tag) => selected.has(tag.id)).map((tag) => tag.id);
}

function renderDefinition(tag: OcTagDefinition): string {
  const category = OC_TAG_CATEGORIES.find((item) => item.id === tag.category)!;
  return `### ${tag.name}｜${category.name}${tag.subgroup ? ` · ${tag.subgroup}` : ""}\n${tag.description}`;
}

function renderBlock(
  ids: readonly string[],
  version: BlockVersion = CURRENT_VERSION,
): string {
  const marker = markers(version);
  return [
    marker.start,
    `${marker.selection}${JSON.stringify(ids)}${SELECTION_SUFFIX}`,
    "## OC 标签与人格解释",
    OC_TAG_INTERPRETATION_RULES,
    ...(version === "v2" ? [PERSONALITY_PRIORITY_RULE] : []),
    ...ids.map((id) => renderDefinition(getOcTag(id)!)),
    marker.end,
  ].join("\n\n");
}

interface ParsedBlock {
  ids: string[];
  base: string;
}

/**
 * Only our complete, canonical, versioned suffix is editable as managed text.
 * Similar markers, unknown versions, partial imports, and hand-edited prose
 * remain ordinary user text rather than becoming an unsafe deletion target.
 */
function parseBlock(prompt: string): ParsedBlock | undefined {
  // v1 remains exact so existing documents can be opened and safely upgraded.
  const version = (["v2", "v1"] as const).find((item) =>
    prompt.endsWith(markers(item).end),
  );
  if (!version) return;
  const marker = markers(version);
  const start = prompt.lastIndexOf(marker.start);
  if (start < 0 || (start > 0 && !prompt.slice(0, start).endsWith(SEPARATOR)))
    return;
  const block = prompt.slice(start);
  const prefix = `${marker.start}${SEPARATOR}${marker.selection}`;
  if (!block.startsWith(prefix)) return;
  const metadataEnd = block.indexOf(SELECTION_SUFFIX, prefix.length);
  if (metadataEnd < 0) return;
  const metadata = block.slice(prefix.length, metadataEnd);
  // A selection cannot contain more IDs or metadata than the bundled catalog.
  if (metadata.length > OC_TAGS.length * 100) return;
  let value: unknown;
  try {
    value = JSON.parse(metadata);
  } catch {
    return;
  }
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > OC_TAGS.length
  )
    return;
  if (value.some((id) => typeof id !== "string" || !getOcTag(id))) return;
  const ids = normalizedIds(value);
  if (ids.length !== value.length || block !== renderBlock(ids, version))
    return;
  return {
    ids,
    base: start === 0 ? "" : prompt.slice(0, start - SEPARATOR.length),
  };
}

export function selectedOcTagIds(prompt: string): string[] {
  return parseBlock(prompt)?.ids ?? [];
}

export function stripOcTagBlock(prompt: string): string {
  return parseBlock(prompt)?.base ?? prompt;
}

export function updateOcTagSelection(
  prompt: string,
  ids: readonly string[],
): string {
  const base = stripOcTagBlock(prompt);
  const selected = normalizedIds(ids);
  if (!selected.length) return base;
  return `${base}${base.length ? SEPARATOR : ""}${renderBlock(selected)}`;
}
