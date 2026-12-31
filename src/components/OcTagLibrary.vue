<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { Check, ChevronDown, ChevronRight, Search, X } from "lucide-vue-next";
import AppDialog from "./AppDialog.vue";
import {
  OC_TAG_CATEGORIES,
  OC_TAGS,
  getOcTag,
  type OcTagDefinition,
} from "../data/oc-tags";
import { findOcTagConflicts } from "../core/personas/oc-tag-conflicts";

const props = defineProps<{
  modelValue: readonly string[];
  disabled?: boolean;
}>();
const emit = defineEmits<{
  "update:modelValue": [value: string[]];
}>();
const opened = ref(false);
const selection = ref<string[]>([]);
const query = ref("");
const category = ref("personality");
const previewId = ref("");
const onlySelected = ref(false);
const definition = ref<HTMLDetailsElement>();
const scrollArea = ref<HTMLElement>();
const entry = ref<HTMLButtonElement>();
const selected = computed(() => resolveTags(props.modelValue));
const draftTags = computed(() => resolveTags(selection.value));
const conflicts = computed(() => findOcTagConflicts(props.modelValue));
const draftConflicts = computed(() => findOcTagConflicts(selection.value));
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) opened.value = false;
  },
);
const visibleTags = computed(() => {
  const term = query.value.trim().toLocaleLowerCase();
  return OC_TAGS.filter((tag) => {
    if (onlySelected.value && !selection.value.includes(tag.id)) return false;
    if (!term) return onlySelected.value || tag.category === category.value;
    return [tag.name, tag.description, tag.subgroup || ""]
      .join(" ")
      .toLocaleLowerCase()
      .includes(term);
  });
});
const visibleGroups = computed(() => {
  const groups = new Map<
    string,
    { id: string; label: string; tags: OcTagDefinition[] }
  >();
  const showCategory = onlySelected.value || !!query.value.trim();
  for (const tag of visibleTags.value) {
    const id = `${tag.category}:${tag.subgroup || ""}`;
    let group = groups.get(id);
    if (!group) {
      const name = OC_TAG_CATEGORIES.find(
        (item) => item.id === tag.category,
      )?.name;
      group = {
        id,
        label: [showCategory ? name : "", tag.subgroup]
          .filter(Boolean)
          .join(" · "),
        tags: [],
      };
      groups.set(id, group);
    }
    group.tags.push(tag);
  }
  return [...groups.values()];
});
const activeCategory = computed(() =>
  OC_TAG_CATEGORIES.find((item) => item.id === category.value),
);
const previewTag = computed(
  () => getOcTag(previewId.value) || visibleTags.value[0],
);
const facetLabels = [
  ["surface", "表层性格"],
  ["charm", "专属萌癖"],
  ["jealousy", "吃醋人格"],
  ["shadow", "隐藏阴暗"],
  ["flaw", "人格缺陷"],
] as const;
function resolveTags(ids: readonly string[]) {
  return [...new Set(ids)].flatMap((id) => {
    const tag = getOcTag(id);
    return tag ? [tag] : [];
  });
}
function open() {
  if (props.disabled) return;
  entry.value?.focus({ preventScroll: true });
  selection.value = selected.value.map((tag) => tag.id);
  query.value = "";
  onlySelected.value = false;
  previewId.value = "";
  opened.value = true;
}
function apply() {
  if (props.disabled) return;
  emit(
    "update:modelValue",
    resolveTags(selection.value).map((tag) => tag.id),
  );
  opened.value = false;
}
function close() {
  opened.value = false;
  void nextTick(() => entry.value?.focus({ preventScroll: true }));
}
function remove(id: string) {
  if (props.disabled) return;
  emit(
    "update:modelValue",
    props.modelValue.filter((value) => value !== id),
  );
}
function toggle(id: string, checked: boolean) {
  if (props.disabled) return;
  previewId.value = id;
  selection.value = checked
    ? [...new Set([...selection.value, id])]
    : selection.value.filter((value) => value !== id);
}
function chooseCategory(id: string) {
  resetScroll();
  category.value = id;
  query.value = "";
  onlySelected.value = false;
  previewId.value = "";
  if (definition.value) definition.value.open = false;
}
function resetScroll() {
  if (scrollArea.value) scrollArea.value.scrollTop = 0;
}
function toggleSelected() {
  resetScroll();
  onlySelected.value = !onlySelected.value;
  previewId.value = "";
}
</script>

<template>
  <section class="oc-tag-library" aria-label="OC 标签库">
    <button
      ref="entry"
      class="oc-library-entry"
      type="button"
      aria-label="选择 OC 标签"
      :disabled="disabled"
      :aria-expanded="opened"
      @click="open"
    >
      <span class="oc-entry-title"
        >OC 标签<small>{{
          selected.length ? `已选 ${selected.length}` : "可选"
        }}</small></span
      >
      <span class="oc-entry-action"
        >{{ selected.length ? "调整" : "选择"
        }}<ChevronRight :size="16" aria-hidden="true"
      /></span>
    </button>
    <div
      v-if="selected.length"
      class="oc-summary-tags"
      aria-label="已选 OC 标签"
    >
      <button
        v-for="tag in selected.slice(0, 4)"
        :key="tag.id"
        type="button"
        :disabled="disabled"
        :aria-label="`移除${tag.name}标签`"
        @click="remove(tag.id)"
      >
        {{ tag.name }}<X :size="12" aria-hidden="true" />
      </button>
      <button
        v-if="selected.length > 4"
        type="button"
        :disabled="disabled"
        @click="open"
      >
        +{{ selected.length - 4 }}
      </button>
    </div>
    <button
      v-if="conflicts.length"
      class="oc-conflict-entry"
      type="button"
      :disabled="disabled"
      @click="open"
    >
      {{ conflicts.length }} 组标签有不同倾向，可补充适用场景<ChevronRight
        :size="14"
        aria-hidden="true"
      />
    </button>
  </section>

  <AppDialog v-if="opened" title="OC 标签库" compact @close="close">
    <div class="oc-picker">
      <div class="oc-navigation">
        <div class="oc-search">
          <Search :size="16" aria-hidden="true" />
          <input
            v-model="query"
            type="search"
            aria-label="搜索 OC 标签"
            placeholder="搜索标签或定义"
            :disabled="disabled"
            @input="resetScroll"
          />
        </div>
        <div class="oc-categories" role="group" aria-label="OC 标签分类">
          <button
            v-for="item in OC_TAG_CATEGORIES"
            :key="item.id"
            type="button"
            :aria-pressed="
              !query.trim() && !onlySelected && category === item.id
            "
            @click="chooseCategory(item.id)"
          >
            {{ item.name }}
          </button>
        </div>
      </div>
      <div class="oc-results-heading">
        <span
          >{{
            onlySelected
              ? "已选标签"
              : query.trim()
                ? "全部分类搜索结果"
                : activeCategory?.name
          }}
          · {{ visibleTags.length }}</span
        >
        <button
          type="button"
          :aria-pressed="onlySelected"
          @click="toggleSelected"
        >
          已选 {{ draftTags.length }}
        </button>
      </div>
      <div ref="scrollArea" class="oc-picker-scroll">
        <div
          v-if="visibleTags.length"
          class="oc-option-groups"
          role="group"
          :aria-label="
            onlySelected
              ? '已选标签选项'
              : query.trim()
                ? 'OC 标签搜索结果'
                : `${activeCategory?.name}标签`
          "
        >
          <section
            v-for="group in visibleGroups"
            :key="group.id"
            class="oc-option-group"
          >
            <h3 v-if="group.label" class="oc-group-heading">
              {{ group.label }}<span>{{ group.tags.length }}</span>
            </h3>
            <div class="oc-tag-options">
              <label
                v-for="tag in group.tags"
                :key="tag.id"
                class="oc-tag-choice"
                :class="{ selected: selection.includes(tag.id) }"
              >
                <input
                  type="checkbox"
                  :aria-label="tag.name"
                  :checked="selection.includes(tag.id)"
                  :disabled="disabled"
                  @focus="previewId = tag.id"
                  @change="
                    toggle(tag.id, ($event.target as HTMLInputElement).checked)
                  "
                />
                <span>{{ tag.name }}</span>
                <span class="oc-selection-mark" aria-hidden="true"
                  ><Check v-if="selection.includes(tag.id)" :size="12"
                /></span>
              </label>
            </div>
          </section>
        </div>
        <p v-else class="oc-empty" role="status">
          {{
            onlySelected && !query.trim()
              ? "还没有选择标签。"
              : "没有找到匹配标签，试试其他关键词。"
          }}
        </p>
      </div>
      <details
        v-if="previewTag"
        ref="definition"
        class="oc-definition"
        aria-label="标签定义"
      >
        <summary>
          <span
            >查看定义 · <strong>{{ previewTag.name }}</strong></span
          ><ChevronDown :size="14" aria-hidden="true" />
        </summary>
        <dl v-if="previewTag.facets">
          <template v-for="[key, label] in facetLabels" :key="key"
            ><dt>{{ label }}</dt>
            <dd>{{ previewTag.facets[key] }}</dd></template
          >
        </dl>
        <p v-else>{{ previewTag.description }}</p>
      </details>
      <details v-if="draftConflicts.length" class="oc-conflicts">
        <summary>{{ draftConflicts.length }} 组标签有不同倾向</summary>
        <p>可以保留组合，建议在正文说明何时表现哪一面。</p>
        <ul>
          <li
            v-for="conflict in draftConflicts"
            :key="conflict.tags.map((tag) => tag.id).join(':')"
          >
            <strong>{{
              conflict.tags.map((tag) => tag.name).join(" / ")
            }}</strong
            >：{{ conflict.reason }}
          </li>
        </ul>
      </details>
    </div>
    <template #footer>
      <button
        class="btn oc-clear"
        type="button"
        aria-label="清空标签"
        :disabled="disabled || !selection.length"
        @click="selection = []"
      >
        清空
      </button>
      <button class="btn" type="button" @click="close">取消</button>
      <button
        class="btn primary"
        type="button"
        :disabled="disabled"
        @click="apply"
      >
        应用 {{ draftTags.length }} 个标签
      </button>
    </template>
  </AppDialog>
</template>

<style scoped>
.oc-tag-library {
  min-width: 0;
  padding: 0 16px 13px;
  border: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
  border-radius: 16px;
  background: var(--panel);
}
.oc-library-entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 48px;
  width: 100%;
  padding: 9px 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.oc-entry-title small {
  margin-left: 10px;
  color: var(--muted);
  font-size: 11px;
}
.oc-entry-action {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--muted);
  font-size: 12px;
}
.oc-summary-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 0 8px;
}
.oc-summary-tags button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  min-height: 32px;
  padding: 4px 9px;
  border: 1px solid color-mix(in srgb, var(--accent) 20%, var(--line));
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 6%, var(--panel));
  color: var(--ink);
  font: inherit;
  font-size: 12px;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.oc-summary-tags svg {
  flex-shrink: 0;
  color: var(--muted);
}
.oc-empty {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.7;
}
.oc-conflict-entry {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 7px 0 0;
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}
.oc-conflict-entry svg {
  flex-shrink: 0;
}
:global(.dialog-compact:has(.oc-picker)) {
  --picker-accent: var(--accent);
  width: 560px;
  height: min(740px, calc(var(--app-height, 100dvh) - 32px));
  max-height: calc(var(--app-height, 100dvh) - 32px);
  border-radius: 18px;
}
:global(.dialog-compact:has(.oc-picker) .dialog-header) {
  padding: 10px 16px 4px;
}
:global(.dialog-compact:has(.oc-picker) .dialog-header h2) {
  font-size: 17px;
  font-weight: 600;
}
:global(.dialog-compact:has(.oc-picker) .dialog-body) {
  display: flex;
  flex: 1;
  min-height: 0;
  padding: 0;
  overflow: hidden;
}
:global(.dialog-compact:has(.oc-picker) .dialog-footer) {
  gap: 8px;
  padding: 12px 16px max(12px, env(safe-area-inset-bottom));
}
:global(.dialog-compact:has(.oc-picker) .dialog-footer .btn) {
  min-width: 64px;
  padding-inline: 12px;
  border-radius: 11px;
  font-size: 13px;
}
:global(.dialog-compact:has(.oc-picker) .dialog-footer .primary) {
  border-color: var(--picker-accent);
  background: var(--picker-accent);
  color: var(--on-accent);
}
:global(.dialog-compact:has(.oc-picker) .dialog-footer .oc-clear) {
  min-width: 42px;
  padding-inline: 0;
  border-color: transparent;
  background: transparent;
}
.oc-picker {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.oc-navigation {
  flex-shrink: 0;
  padding: 6px 16px 0;
  border-bottom: 1px solid var(--line);
}
.oc-search {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 7px;
  padding: 0 11px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: var(--soft);
  color: var(--muted);
}
.oc-search svg {
  flex-shrink: 0;
}
.oc-search input {
  width: 100%;
  min-width: 0;
  min-height: 38px;
  padding: 8px 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 13px;
  outline: none;
  box-shadow: none;
}
.oc-search:focus-within {
  outline: 2px solid color-mix(in srgb, var(--picker-accent) 45%, transparent);
  outline-offset: 2px;
}
.oc-categories {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
}
.oc-categories button {
  position: relative;
  min-width: 0;
  min-height: 44px;
  padding: 8px 0 11px;
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}
.oc-categories button[aria-pressed="true"] {
  color: var(--ink);
  font-weight: 600;
}
.oc-categories button[aria-pressed="true"]::after {
  content: "";
  position: absolute;
  right: calc(50% - 9px);
  bottom: 3px;
  width: 18px;
  height: 3px;
  border-radius: 2px;
  background: var(--picker-accent);
}
.oc-results-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-shrink: 0;
  min-height: 44px;
  padding: 4px 16px;
  background: color-mix(in srgb, var(--soft) 65%, var(--panel));
  color: var(--muted);
  font-size: 11px;
}
.oc-results-heading button {
  min-height: 34px;
  padding: 5px 9px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--picker-accent);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.oc-results-heading button[aria-pressed="true"] {
  background: color-mix(in srgb, var(--picker-accent) 10%, var(--panel));
}
.oc-picker-scroll {
  flex: 1;
  min-height: 0;
  padding: 0 16px 16px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  background: color-mix(in srgb, var(--soft) 65%, var(--panel));
}
.oc-option-group + .oc-option-group {
  margin-top: 18px;
}
.oc-group-heading {
  display: flex;
  align-items: baseline;
  gap: 7px;
  margin: 3px 2px 9px;
  color: var(--muted);
  font-size: 11px;
  font-weight: 400;
  line-height: 1.6;
}
.oc-group-heading span {
  font-size: 10px;
}
.oc-tag-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-content: start;
  gap: 9px;
}
.oc-tag-choice {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  min-height: 56px;
  padding: 12px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: var(--panel);
  color: var(--ink);
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.oc-tag-choice input {
  position: absolute;
  z-index: 1;
  inset: 0;
  width: 100%;
  height: 100%;
  min-height: 0;
  margin: 0;
  padding: 0;
  opacity: 0;
  cursor: pointer;
}
.oc-selection-mark {
  display: grid;
  flex: 0 0 17px;
  place-items: center;
  width: 17px;
  height: 17px;
  border: 1px solid color-mix(in srgb, var(--muted) 40%, transparent);
  border-radius: 5px;
  color: var(--on-accent);
}
.oc-tag-choice.selected .oc-selection-mark {
  border-color: var(--picker-accent);
  background: var(--picker-accent);
}
.oc-tag-choice.selected {
  border-color: color-mix(in srgb, var(--picker-accent) 35%, var(--line));
  background: color-mix(in srgb, var(--picker-accent) 5%, var(--panel));
  color: var(--ink);
}
.oc-tag-choice:has(input:focus-visible) {
  outline: 2px solid var(--picker-accent);
  outline-offset: -3px;
}
button:focus-visible,
summary:focus-visible {
  outline: 2px solid var(--picker-accent, var(--accent));
  outline-offset: 2px;
}
.oc-definition,
.oc-conflicts {
  margin: 14px 0 0;
  border-top: 1px solid var(--line);
  color: var(--muted);
  font-size: 11px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.oc-definition {
  flex-shrink: 0;
  margin: 0;
  padding: 0 18px;
}
.oc-conflicts {
  flex-shrink: 0;
  max-height: 24dvh;
  margin: 0;
  padding: 0 18px;
  overflow-y: auto;
}
.oc-conflicts[open] {
  padding-bottom: 12px;
}
.oc-definition > dl,
.oc-definition > p {
  max-height: min(24dvh, 180px);
  margin-bottom: 12px;
  overflow-y: auto;
}
.oc-definition summary,
.oc-conflicts summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 46px;
  list-style: none;
  cursor: pointer;
}
.oc-definition summary::-webkit-details-marker {
  display: none;
}
.oc-definition summary::after {
  display: none;
}
.oc-definition summary svg {
  flex-shrink: 0;
}
.oc-definition[open] summary svg {
  transform: rotate(180deg);
}
.oc-definition strong,
.oc-conflicts strong {
  color: var(--ink);
  font-weight: 500;
}
.oc-definition p,
.oc-conflicts p {
  margin: 0;
  white-space: pre-line;
}
.oc-definition dl {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 6px 10px;
  margin-top: 0;
  margin-bottom: 12px;
}
.oc-definition dt,
.oc-definition dd {
  margin: 0;
}
.oc-definition dt {
  color: var(--ink);
}
.oc-conflicts ul {
  padding-left: 18px;
  margin: 6px 0 0;
}
.oc-conflicts li + li {
  margin-top: 5px;
}
.oc-clear {
  margin-right: auto;
  color: var(--muted);
}
button:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
@media (max-width: 720px) {
  :global(.dialog-compact:has(.oc-picker)) {
    height: calc(var(--app-height, 100dvh) - 24px);
    max-height: calc(var(--app-height, 100dvh) - 24px);
    border-radius: 16px;
  }
}
@media (max-width: 360px) {
  .oc-categories {
    gap: 3px;
  }
  .oc-categories button {
    font-size: 10px;
  }
  .oc-tag-choice {
    gap: 6px;
    padding-inline: 10px;
    font-size: 11px;
  }
}
</style>
