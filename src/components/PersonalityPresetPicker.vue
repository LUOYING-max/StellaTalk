<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import { Check, ChevronDown, ChevronRight } from "lucide-vue-next";
import AppDialog from "./AppDialog.vue";
import {
  PERSONALITY_AUDIENCES,
  PERSONALITY_CATEGORIES,
  type PersonalityAudience,
  type PersonalityCategory,
} from "../data/personalities";
import {
  publishedPersonalities as personalities,
  refreshPublishedCatalog,
} from "../core/catalog";

const props = defineProps<{
  modelValue: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{ apply: [value: string] }>();
const opened = ref(false);
const selection = ref("");
const audience = ref<PersonalityAudience>("male");
const category = ref<PersonalityCategory | "all">("all");
const preview = ref<HTMLDetailsElement>();
const scrollArea = ref<HTMLElement>();
const entry = ref<HTMLButtonElement>();
const radioName = useId();
const catalogError = ref("");
const catalogLoading = ref(false);
let catalogRequest: AbortController | undefined;
async function refreshCatalog() {
  catalogRequest?.abort();
  const request = new AbortController();
  catalogRequest = request;
  catalogLoading.value = true;
  catalogError.value = "";
  const timeout = setTimeout(() => request.abort(), 15_000);
  try {
    await refreshPublishedCatalog("personalities", request.signal);
  } catch {
    if (catalogRequest === request)
      catalogError.value = "公共性格暂时无法更新，仍可选择已加载的性格。";
  } finally {
    clearTimeout(timeout);
    if (catalogRequest === request) catalogLoading.value = false;
  }
}
onBeforeUnmount(() => {
  catalogRequest?.abort();
  catalogRequest = undefined;
});
const currentPreset = computed(() =>
  personalities.value.find((preset) => preset.id === props.modelValue),
);
const currentLabel = computed(
  () =>
    currentPreset.value?.name ||
    (props.modelValue === "blank" ? "空白" : "自定义"),
);
const selectedPreset = computed(() =>
  personalities.value.find((preset) => preset.id === selection.value),
);
const selectionLabel = computed(
  () =>
    selectedPreset.value?.name ||
    (selection.value === "blank" ? "空白" : "自定义"),
);
const audiencePresets = computed(() =>
  personalities.value.filter((preset) => preset.audience === audience.value),
);
const categories = computed(() =>
  PERSONALITY_CATEGORIES.filter((item) =>
    audiencePresets.value.some((preset) => preset.category === item.id),
  ),
);
const visiblePresets = computed(() =>
  audiencePresets.value.filter(
    (preset) => category.value === "all" || preset.category === category.value,
  ),
);
watch(
  () => [props.disabled, props.modelValue],
  () => {
    opened.value = false;
  },
);
watch(selection, () => {
  if (preview.value) preview.value.open = false;
});
function open() {
  if (props.disabled) return;
  entry.value?.focus({ preventScroll: true });
  selection.value = currentPreset.value?.id || props.modelValue;
  audience.value = currentPreset.value?.audience || "male";
  category.value = "all";
  opened.value = true;
  void refreshCatalog();
}
function chooseAudience(value: PersonalityAudience) {
  if (scrollArea.value) scrollArea.value.scrollTop = 0;
  audience.value = value;
  category.value = "all";
}
function chooseCategory(value: PersonalityCategory | "all") {
  if (scrollArea.value) scrollArea.value.scrollTop = 0;
  category.value = value;
}
function close() {
  opened.value = false;
  void nextTick(() => entry.value?.focus({ preventScroll: true }));
}
function apply() {
  if (props.disabled) return;
  const choice = selection.value;
  if (choice !== "blank" && choice !== "custom" && !selectedPreset.value)
    return;
  opened.value = false;
  emit("apply", choice);
}
</script>

<template>
  <section class="personality-presets" aria-label="基础性格">
    <button
      ref="entry"
      class="personality-preset-entry"
      type="button"
      aria-label="选择基础性格"
      :aria-expanded="opened"
      :disabled="disabled"
      @click="open"
    >
      <span
        >基础性格<small>{{ currentLabel }}</small></span
      >
      <span class="preset-entry-action"
        >选择<ChevronRight :size="16" aria-hidden="true"
      /></span>
    </button>
  </section>

  <AppDialog v-if="opened" title="基础性格" compact @close="close">
    <div class="personality-picker">
      <div class="personality-navigation">
        <div
          class="personality-audiences"
          role="group"
          aria-label="性格阅读偏好"
        >
          <button
            v-for="item in PERSONALITY_AUDIENCES"
            :key="item.id"
            type="button"
            :aria-pressed="audience === item.id"
            @click="chooseAudience(item.id)"
          >
            {{ item.name
            }}<small>{{
              personalities.filter((preset) => preset.audience === item.id)
                .length
            }}</small>
          </button>
        </div>
        <div class="personality-categories" role="group" aria-label="性格题材">
          <button
            type="button"
            :aria-pressed="category === 'all'"
            @click="chooseCategory('all')"
          >
            全部
          </button>
          <button
            v-for="item in categories"
            :key="item.id"
            type="button"
            :aria-pressed="category === item.id"
            @click="chooseCategory(item.id)"
          >
            {{ item.name }}
          </button>
        </div>
      </div>
      <div ref="scrollArea" class="personality-picker-scroll">
        <div
          class="personality-edit-modes"
          role="group"
          aria-label="性格编辑方式"
        >
          <label :class="{ selected: selection === 'custom' }">
            <input
              v-model="selection"
              type="radio"
              :name="radioName"
              value="custom"
              aria-label="自定义"
            />
            <span>自定义<small>保留当前正文</small></span>
            <span class="personality-selection-mark" aria-hidden="true"
              ><Check v-if="selection === 'custom'" :size="12"
            /></span>
          </label>
          <label
            class="blank-personality"
            :class="{ selected: selection === 'blank' }"
          >
            <input
              v-model="selection"
              type="radio"
              :name="radioName"
              value="blank"
              aria-label="空白"
            />
            <span>空白<small>清空后重新写</small></span>
            <span class="personality-selection-mark" aria-hidden="true"
              ><Check v-if="selection === 'blank'" :size="12"
            /></span>
          </label>
        </div>
        <p class="personality-results" role="status">
          {{ audience === "male" ? "男频" : "女频" }} ·
          {{ visiblePresets.length }} 个角色
        </p>
        <p v-if="catalogLoading" class="personality-picker-copy" role="status">
          正在更新公共性格…
        </p>
        <p v-if="catalogError" class="personality-picker-copy" role="status">
          {{ catalogError }}
          <button type="button" @click="refreshCatalog">重试</button>
        </p>
        <div
          v-if="visiblePresets.length"
          class="personality-options"
          role="group"
          aria-label="预设性格"
        >
          <label
            v-for="preset in visiblePresets"
            :key="preset.id"
            class="personality-choice"
            :class="{ selected: selection === preset.id }"
          >
            <input
              v-model="selection"
              type="radio"
              :name="radioName"
              :value="preset.id"
              :aria-label="preset.name"
            />
            <span class="personality-choice-avatar" aria-hidden="true">{{
              preset.avatar
            }}</span>
            <span class="personality-choice-body">
              <span class="personality-choice-heading"
                ><strong>{{ preset.name }}</strong
                ><small>{{ preset.genre }}</small></span
              >
              <span class="personality-tagline">{{ preset.tagline }}</span>
            </span>
            <span class="personality-selection-mark" aria-hidden="true"
              ><Check v-if="selection === preset.id" :size="12"
            /></span>
          </label>
        </div>
        <p v-else class="personality-empty">
          当前筛选下没有匹配角色，可以换个题材。
        </p>
      </div>
      <details v-if="selectedPreset" ref="preview" class="personality-preview">
        <summary>
          <span
            >查看原文 · <strong>{{ selectedPreset.name }}</strong></span
          ><ChevronDown :size="14" aria-hidden="true" />
        </summary>
        <p>{{ selectedPreset.systemPrompt }}</p>
      </details>
      <p v-else class="personality-mode-hint">
        {{
          selection === "blank"
            ? "应用空白后会再次确认，并清除性格正文与 OC 标签。"
            : "应用自定义会保留当前正文和 OC 标签，返回后可继续编辑。"
        }}
      </p>
    </div>
    <template #footer>
      <button class="btn" type="button" @click="close">取消</button>
      <button
        class="btn primary"
        type="button"
        :disabled="disabled"
        @click="apply"
      >
        应用{{ selectionLabel }}
      </button>
    </template>
  </AppDialog>
</template>

<style scoped>
.personality-presets {
  min-width: 0;
  padding: 0 16px;
  border: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
  border-radius: 16px;
  background: var(--panel);
}
.personality-preset-entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-height: 52px;
  padding: 10px 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.personality-preset-entry small {
  margin-left: 10px;
  color: var(--muted);
  font-size: 11px;
}
.preset-entry-action {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  color: var(--muted);
  font-size: 12px;
}
:global(.dialog-compact:has(.personality-picker)) {
  --picker-accent: var(--accent);
  width: 560px;
  height: min(740px, calc(var(--app-height, 100dvh) - 32px));
  max-height: calc(var(--app-height, 100dvh) - 32px);
  border-radius: 18px;
}
:global(.dialog-compact:has(.personality-picker) .dialog-header) {
  padding: 10px 16px 4px;
}
:global(.dialog-compact:has(.personality-picker) .dialog-header h2) {
  font-size: 17px;
  font-weight: 600;
}
:global(.dialog-compact:has(.personality-picker) .dialog-body) {
  display: flex;
  flex: 1;
  min-height: 0;
  padding: 0;
  overflow: hidden;
}
:global(.dialog-compact:has(.personality-picker) .dialog-footer) {
  gap: 10px;
  padding: 12px 16px max(12px, env(safe-area-inset-bottom));
}
:global(.dialog-compact:has(.personality-picker) .dialog-footer .btn) {
  border-radius: 11px;
  font-size: 13px;
  overflow-wrap: anywhere;
}
:global(.dialog-compact:has(.personality-picker) .dialog-footer .primary) {
  border-color: var(--picker-accent);
  background: var(--picker-accent);
  color: var(--on-accent);
}
.personality-picker {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.personality-navigation {
  flex-shrink: 0;
  padding: 0 16px 12px;
  border-bottom: 1px solid var(--line);
}
.personality-audiences {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 24px;
  width: min(240px, 100%);
  margin: 0 auto;
}
.personality-audiences button {
  position: relative;
  min-height: 43px;
  padding: 8px 4px 11px;
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 14px;
  cursor: pointer;
}
.personality-audiences small {
  margin-left: 5px;
  font-size: 10px;
  font-weight: 400;
}
.personality-audiences button[aria-pressed="true"] {
  color: var(--ink);
  font-weight: 600;
}
.personality-audiences button[aria-pressed="true"]::after {
  content: "";
  position: absolute;
  right: calc(50% - 10px);
  bottom: 3px;
  width: 20px;
  height: 3px;
  border-radius: 2px;
  background: var(--picker-accent);
}
.personality-categories {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 9px;
}
.personality-categories button {
  min-height: 32px;
  padding: 5px 10px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: var(--soft);
  color: var(--muted);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.personality-categories button[aria-pressed="true"] {
  background: color-mix(in srgb, var(--picker-accent) 10%, var(--panel));
  color: var(--picker-accent);
}
.personality-picker-scroll {
  flex: 1;
  min-height: 0;
  padding: 14px 16px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  background: color-mix(in srgb, var(--soft) 65%, var(--panel));
}
.personality-edit-modes {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.personality-edit-modes label {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  min-height: 62px;
  padding: 10px 12px;
  border: 1px solid transparent;
  border-radius: 11px;
  background: var(--panel);
  color: var(--ink);
  font-size: 13px;
  line-height: 1.5;
  cursor: pointer;
}
.personality-edit-modes small {
  display: block;
  margin-top: 3px;
  color: var(--muted);
  font-size: 10px;
}
.personality-results {
  margin: 18px 2px 9px;
  color: var(--muted);
  font-size: 11px;
}
.personality-picker-copy,
.personality-empty {
  margin: 0 0 9px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.7;
}
.personality-picker-copy button {
  padding: 4px 6px;
  border: 0;
  background: transparent;
  color: var(--picker-accent);
  font: inherit;
  cursor: pointer;
}
.personality-options {
  overflow: hidden;
  border-radius: 12px;
  background: var(--panel);
}
.personality-choice {
  position: relative;
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  min-height: 88px;
  padding: 14px 12px;
  border-bottom: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
  color: var(--ink);
  line-height: 1.5;
  cursor: pointer;
}
.personality-choice:last-child {
  border-bottom: 0;
}
.personality-choice-avatar {
  display: grid;
  flex: 0 0 40px;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: var(--soft);
  font-size: 22px;
}
.personality-choice-body {
  display: block;
  flex: 1;
  min-width: 0;
}
.personality-choice-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 3px 7px;
  overflow-wrap: anywhere;
}
.personality-choice strong {
  font-size: 14px;
  font-weight: 500;
}
.personality-choice small {
  color: var(--muted);
  font-size: 10px;
}
.personality-tagline {
  display: -webkit-box;
  margin-top: 5px;
  overflow: hidden;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.6;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow-wrap: anywhere;
}
.personality-picker input[type="radio"] {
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
.personality-selection-mark {
  display: grid;
  flex: 0 0 18px;
  place-items: center;
  width: 18px;
  height: 18px;
  border: 1px solid color-mix(in srgb, var(--muted) 40%, transparent);
  border-radius: 50%;
  color: var(--on-accent);
}
.selected > .personality-selection-mark {
  border-color: var(--picker-accent);
  background: var(--picker-accent);
}
.personality-edit-modes label.selected {
  border-color: color-mix(in srgb, var(--picker-accent) 30%, var(--line));
}
.personality-choice.selected {
  background: color-mix(in srgb, var(--picker-accent) 5%, var(--panel));
}
.personality-choice:has(input:focus-visible),
.personality-edit-modes label:has(input:focus-visible) {
  outline: 2px solid var(--picker-accent);
  outline-offset: -3px;
}
button:focus-visible,
summary:focus-visible {
  outline: 2px solid var(--picker-accent, var(--accent));
  outline-offset: 2px;
}
.personality-preview,
.personality-mode-hint {
  flex-shrink: 0;
  margin: 0;
  padding: 0 18px;
  border-top: 1px solid var(--line);
  color: var(--muted);
  font-size: 11px;
  line-height: 1.7;
}
.personality-preview summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 46px;
  list-style: none;
  overflow-wrap: anywhere;
}
.personality-preview summary::-webkit-details-marker,
.personality-preview summary::after {
  display: none;
}
.personality-preview strong {
  color: var(--ink);
  font-weight: 500;
}
.personality-preview svg {
  flex-shrink: 0;
}
.personality-preview[open] svg {
  transform: rotate(180deg);
}
.personality-preview p {
  max-height: min(24dvh, 180px);
  margin: 0 0 12px;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.personality-mode-hint {
  padding-block: 12px;
}
button:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
@media (max-width: 720px) {
  :global(.dialog-compact:has(.personality-picker)) {
    height: calc(var(--app-height, 100dvh) - 24px);
    max-height: calc(var(--app-height, 100dvh) - 24px);
    border-radius: 16px;
  }
}
@media (max-width: 360px) {
  .personality-categories {
    gap: 4px;
  }
  .personality-categories button {
    padding-inline: 7px;
    font-size: 10px;
  }
  .personality-choice {
    gap: 9px;
    padding-inline: 10px;
  }
  .personality-choice-heading {
    gap: 2px 5px;
  }
  .personality-choice small {
    font-size: 9px;
  }
}
</style>
