<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from "vue";
import {
  ChevronRight,
  Download,
  ImagePlus,
  MoreHorizontal,
} from "lucide-vue-next";
import AppDialog from "./AppDialog.vue";
import SharedThemeGallery from "./SharedThemeGallery.vue";
import BackgroundMedia from "./BackgroundMedia.vue";
import ThemeCover from "./ThemeCover.vue";
import { authState } from "../core/auth/session";
import {
  prepareBackground as prepareCover,
  BACKGROUND_ACCEPT,
  isVideoBackground,
} from "../core/media/background";
import { exportTextFile } from "../core/platform/files";
import {
  createCustomTheme,
  getThemeVariables,
  MAX_CUSTOM_THEMES,
  parseThemeFile,
  serializeTheme,
  THEME_FILE_MAX_BYTES,
  type CustomTheme,
} from "../core/themes";
import { setThemePreview } from "../core/themes/runtime";
import { useWorkspaceStore } from "../stores/workspace";

type ColorKey = keyof CustomTheme["colors"];
const store = useWorkspaceStore();
const formId = useId();
const importInput = ref<HTMLInputElement>();
const backgroundInput = ref<HTMLInputElement>();
const draft = ref<CustomTheme>();
const editing = ref(false);
const busy = ref(false);
const livePreview = ref(true);
const status = ref("");
const error = ref("");
const themes = computed(() => store.settings.customThemes ?? []);
const themesExpanded = ref(false);
const visibleThemes = computed(() =>
  themesExpanded.value ? themes.value : themes.value.slice(0, 4),
);
const accountKey = computed(() =>
  [authState.status, authState.user?.id, authState.accessToken].join("\0"),
);
let contextVersion = 0;
let previewApplied = false;

const colorFields: { key: ColorKey; label: string; variable: string }[] = [
  { key: "background", label: "背景", variable: "--bg" },
  { key: "text", label: "文字", variable: "--ink" },
  { key: "accent", label: "主色", variable: "--accent" },
  { key: "panel", label: "面板", variable: "--panel" },
  { key: "userBubble", label: "我的气泡", variable: "--chat-self" },
  { key: "assistantBubble", label: "伙伴气泡", variable: "--chat-message" },
];
const extraColorFields: typeof colorFields = [
  { key: "muted", label: "次要文字", variable: "--muted" },
  { key: "onAccent", label: "主色上的文字", variable: "--on-accent" },
  { key: "border", label: "边框", variable: "--line" },
  { key: "sidebar", label: "侧栏", variable: "--sidebar" },
];
const effects: { value: CustomTheme["effect"]; label: string }[] = [
  { value: "none", label: "无动效" },
  { value: "stars", label: "星空" },
  { value: "petals", label: "花瓣" },
  { value: "moonlight", label: "月光" },
];

// A temporarily empty name should not interrupt color preview while typing.
const previewDraft = computed<CustomTheme | undefined>(() =>
  draft.value
    ? {
        ...draft.value,
        name: draft.value.name.trim().slice(0, 40) || "我的主题",
        ...(draft.value.author !== undefined
          ? { author: draft.value.author.slice(0, 60) }
          : {}),
      }
    : undefined,
);
const previewVariables = computed(() => {
  if (!previewDraft.value) return {};
  try {
    return getThemeVariables(previewDraft.value);
  } catch {
    return {};
  }
});

function clearPreview() {
  if (previewApplied) setThemePreview(null);
  previewApplied = false;
}
watch(
  [previewDraft, livePreview],
  () => {
    if (!previewDraft.value || !livePreview.value) {
      clearPreview();
      return;
    }
    try {
      setThemePreview(previewDraft.value);
      previewApplied = true;
    } catch {
      clearPreview();
    }
  },
  { deep: true, flush: "sync" },
);
watch(
  accountKey,
  () => {
    contextVersion++;
    draft.value = undefined;
    busy.value = false;
    status.value = "";
    error.value = "";
    clearPreview();
  },
  { flush: "sync" },
);
onBeforeUnmount(() => {
  contextVersion++;
  clearPreview();
});

function current(version: number) {
  return version === contextVersion;
}
function report(cause: unknown, fallback: string) {
  const message = cause instanceof Error ? cause.message : fallback;
  error.value = message;
  store.notify(message, "error");
}
function plainTheme(theme: CustomTheme): CustomTheme {
  return JSON.parse(JSON.stringify(theme)) as CustomTheme;
}
function openEditor(theme?: CustomTheme) {
  if (busy.value) return;
  if (!theme && themes.value.length >= MAX_CUSTOM_THEMES) {
    store.notify(
      `最多保存 ${MAX_CUSTOM_THEMES} 个主题，请先删除一个主题。`,
      "error",
    );
    return;
  }
  const active = themes.value.find(
    (item) => item.id === store.settings.activeCustomThemeId,
  );
  const mode =
    active?.mode ??
    (store.settings.theme === "system"
      ? document.documentElement.dataset.theme === "dark"
        ? "dark"
        : "light"
      : ["dark", "starry"].includes(store.settings.theme)
        ? "dark"
        : "light");
  editing.value = !!theme;
  error.value = "";
  livePreview.value = true;
  draft.value = theme ? plainTheme(theme) : createCustomTheme(mode);
}
function closeEditor() {
  if (busy.value) return;
  draft.value = undefined;
  clearPreview();
  error.value = "";
}
function changeMode(event: Event) {
  if (!draft.value) return;
  const mode = (event.target as HTMLSelectElement).value as CustomTheme["mode"];
  draft.value.mode = mode;
  draft.value.colors = createCustomTheme(mode).colors;
}
function colorValue(field: (typeof colorFields)[number]) {
  return (
    draft.value?.colors[field.key] ??
    previewVariables.value[field.variable] ??
    "#ffffff"
  );
}
function changeColor(key: ColorKey, event: Event) {
  if (draft.value)
    draft.value.colors[key] = (event.target as HTMLInputElement).value;
}

async function saveTheme() {
  if (!draft.value || busy.value) return;
  const version = contextVersion;
  error.value = "";
  busy.value = true;
  try {
    const theme = {
      ...draft.value,
      name: draft.value.name.trim(),
    };
    if (!theme.name || theme.name.length > 40)
      throw new Error("主题名称需为 1–40 个字符。");
    if (theme.author?.trim()) theme.author = theme.author.trim();
    else delete theme.author;
    const validated = parseThemeFile(serializeTheme(theme));
    const saved = themes.value
      .filter((item) => item.id !== validated.id)
      .map(plainTheme);
    if (saved.length >= MAX_CUSTOM_THEMES)
      throw new Error(
        `最多保存 ${MAX_CUSTOM_THEMES} 个主题，请先删除一个主题。`,
      );
    await store.setSettings({
      customThemes: [...saved, validated],
      activeCustomThemeId: validated.id,
    });
    if (!current(version)) return;
    draft.value = undefined;
    clearPreview();
    status.value = `已保存并应用「${validated.name}」。`;
    store.notify(status.value, "success");
  } catch (cause) {
    if (current(version)) report(cause, "主题保存失败，请重试。");
  } finally {
    if (current(version)) busy.value = false;
  }
}
async function applyTheme(theme: CustomTheme) {
  if (busy.value) return;
  const version = contextVersion;
  busy.value = true;
  try {
    await store.setSettings({ activeCustomThemeId: theme.id });
    if (current(version)) status.value = `已应用「${theme.name}」。`;
  } catch (cause) {
    if (current(version)) report(cause, "主题应用失败，请重试。");
  } finally {
    if (current(version)) busy.value = false;
  }
}
async function removeTheme(theme: CustomTheme) {
  if (busy.value) return;
  const version = contextVersion;
  busy.value = true;
  try {
    await store.setSettings({
      customThemes: themes.value
        .filter((item) => item.id !== theme.id)
        .map(plainTheme),
      ...(store.settings.activeCustomThemeId === theme.id
        ? { activeCustomThemeId: "" }
        : {}),
    });
    if (current(version)) status.value = `已删除「${theme.name}」。`;
  } catch (cause) {
    if (current(version)) report(cause, "主题删除失败，请重试。");
  } finally {
    if (current(version)) busy.value = false;
  }
}
async function restoreDefault() {
  if (busy.value) return;
  const version = contextVersion;
  busy.value = true;
  try {
    await store.setSettings({ theme: "light", activeCustomThemeId: "" });
    if (current(version)) status.value = "已恢复默认主题。";
  } catch (cause) {
    if (current(version)) report(cause, "恢复默认主题失败，请重试。");
  } finally {
    if (current(version)) busy.value = false;
  }
}
async function importTheme(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || busy.value) return;
  const version = contextVersion;
  busy.value = true;
  status.value = "";
  try {
    if (!file.size || file.size > THEME_FILE_MAX_BYTES)
      throw new Error("主题文件不能为空，且不能超过 2 MiB。");
    const theme = parseThemeFile(await file.text());
    if (!current(version)) return;
    if (themes.value.length >= MAX_CUSTOM_THEMES)
      throw new Error(
        `最多保存 ${MAX_CUSTOM_THEMES} 个主题，请先删除一个主题。`,
      );
    const duplicate = themes.value.some((item) => item.id === theme.id);
    if (duplicate) theme.id = createCustomTheme().id;
    await store.setSettings({
      customThemes: [...themes.value.map(plainTheme), theme],
    });
    if (!current(version)) return;
    status.value = `已导入「${theme.name}」${duplicate ? "的副本" : ""}，点击「应用」即可使用。`;
    store.notify(status.value, "success");
  } catch (cause) {
    if (current(version)) report(cause, "主题导入失败，请重新选择文件。");
  } finally {
    if (current(version)) busy.value = false;
  }
}
async function exportTheme(theme: CustomTheme) {
  if (busy.value) return;
  const version = contextVersion;
  busy.value = true;
  try {
    const result = await exportTextFile({
      content: serializeTheme(theme),
      filename: `樱绊-主题-${theme.id}.json`,
      mimeType: "application/json",
    });
    if (current(version) && result !== "cancelled") {
      status.value =
        result === "shared" ? "主题已交给系统分享。" : "主题已导出。";
      store.notify(status.value, "success");
    }
  } catch (cause) {
    if (current(version)) report(cause, "主题导出失败，请重试。");
  } finally {
    if (current(version)) busy.value = false;
  }
}
async function uploadBackground(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || !draft.value || busy.value) return;
  const version = contextVersion;
  const themeId = draft.value.id;
  busy.value = true;
  try {
    const background = await prepareCover(file, { maxLength: 1024 * 1024 });
    if (current(version) && draft.value?.id === themeId)
      draft.value.background = background;
  } catch (cause) {
    if (current(version)) report(cause, "背景图片处理失败，请重新选择。");
  } finally {
    if (current(version)) busy.value = false;
  }
}
</script>

<template>
  <section
    class="custom-theme-section"
    aria-label="自定义主题"
    :aria-busy="busy"
  >
    <div class="custom-theme-toolbar" aria-label="主题操作">
      <button
        type="button"
        class="custom-theme-entry"
        :disabled="busy || themes.length >= MAX_CUSTOM_THEMES"
        @click="openEditor()"
      >
        <span>新建主题</span><ChevronRight :size="18" />
      </button>
      <button
        type="button"
        class="custom-theme-entry"
        :disabled="busy || themes.length >= MAX_CUSTOM_THEMES"
        @click="importInput?.click()"
      >
        <span>导入主题</span><ChevronRight :size="18" />
      </button>
      <button
        type="button"
        class="custom-theme-entry"
        :disabled="busy"
        @click="restoreDefault"
      >
        <span>恢复默认</span><ChevronRight :size="18" />
      </button>
      <input
        ref="importInput"
        class="sr-only"
        type="file"
        accept="application/json,.json"
        aria-label="导入主题文件"
        :disabled="busy"
        @change="importTheme"
      />
    </div>
    <slot name="builtin" />
    <SharedThemeGallery />
    <div class="custom-theme-library">
      <div class="custom-theme-heading">
        <div>
          <strong>我的主题</strong
          ><small>{{ themes.length }} / {{ MAX_CUSTOM_THEMES }}</small>
        </div>
      </div>
      <p v-if="!themes.length" class="custom-theme-empty">暂无主题</p>
      <ul v-else class="custom-theme-list">
        <li
          v-for="theme in visibleThemes"
          :key="theme.id"
          class="custom-theme-item"
          :class="{
            'is-active': store.settings.activeCustomThemeId === theme.id,
          }"
        >
          <ThemeCover :theme="theme" />
          <strong class="custom-theme-name">{{ theme.name }}</strong>
          <button
            type="button"
            class="custom-theme-use"
            :aria-label="`应用主题 ${theme.name}`"
            :aria-pressed="store.settings.activeCustomThemeId === theme.id"
            :disabled="busy || store.settings.activeCustomThemeId === theme.id"
            @click="applyTheme(theme)"
          >
            {{
              store.settings.activeCustomThemeId === theme.id
                ? "已使用"
                : "设置"
            }}
          </button>
          <details class="custom-theme-menu">
            <summary :aria-label="`管理主题 ${theme.name}`">
              <MoreHorizontal :size="16" />
            </summary>
            <div
              class="custom-theme-actions"
              @click="
                ($event.currentTarget as HTMLElement)
                  .closest('details')
                  ?.removeAttribute('open')
              "
            >
              <button
                type="button"
                class="custom-theme-link"
                :aria-label="`编辑主题 ${theme.name}`"
                :disabled="busy"
                @click="openEditor(theme)"
              >
                编辑
              </button>
              <button
                type="button"
                class="custom-theme-link"
                :aria-label="`导出主题 ${theme.name}`"
                :disabled="busy"
                @click="exportTheme(theme)"
              >
                <Download :size="13" />导出
              </button>
              <button
                type="button"
                class="custom-theme-link"
                :aria-label="`删除主题 ${theme.name}`"
                :disabled="busy"
                @click="removeTheme(theme)"
              >
                删除
              </button>
            </div>
          </details>
        </li>
      </ul>
      <button
        v-if="themes.length > 4"
        class="custom-theme-link"
        type="button"
        :aria-expanded="themesExpanded"
        @click="themesExpanded = !themesExpanded"
      >
        {{ themesExpanded ? "收起主题" : `展开全部 ${themes.length} 个主题` }}
      </button>
      <p v-if="status" class="custom-theme-status" role="status">
        {{ status }}
      </p>
    </div>

    <AppDialog
      v-if="draft"
      :title="editing ? '编辑主题' : '新建主题'"
      compact
      :dismissible="!busy"
      @close="closeEditor"
    >
      <form :id="formId" class="theme-edit-form" @submit.prevent="saveTheme">
        <fieldset :disabled="busy" class="theme-edit-fields">
          <div
            class="theme-edit-preview"
            :style="previewVariables"
            aria-label="主题效果预览"
          >
            <BackgroundMedia
              v-if="draft.background && isVideoBackground(draft.background)"
              :src="draft.background"
              class="theme-preview-video"
            />
            <span class="theme-preview-title">{{
              draft.name || "我的主题"
            }}</span>
            <span class="theme-preview-bubble companion"
              >今天也有好事发生。</span
            >
            <span class="theme-preview-bubble self">换上喜欢的颜色吧。</span>
          </div>
          <label class="theme-preview-toggle"
            ><input
              v-model="livePreview"
              type="checkbox"
            />实时预览整个界面</label
          >
          <label class="theme-edit-field"
            ><span>主题名称</span
            ><input
              v-model="draft.name"
              aria-label="主题名称"
              maxlength="40"
              required
              autocomplete="off"
          /></label>
          <label class="theme-edit-field"
            ><span>作者（选填）</span
            ><input
              v-model="draft.author"
              aria-label="主题作者"
              maxlength="60"
              autocomplete="off"
          /></label>
          <div class="theme-edit-row">
            <label class="theme-edit-field"
              ><span>基础模式</span
              ><select
                :value="draft.mode"
                aria-label="主题基础模式"
                @change="changeMode"
              >
                <option value="light">浅色</option>
                <option value="dark">深色</option>
              </select></label
            >
            <label class="theme-edit-field"
              ><span>背景动效</span
              ><select v-model="draft.effect" aria-label="主题背景动效">
                <option
                  v-for="effect in effects"
                  :key="effect.value"
                  :value="effect.value"
                >
                  {{ effect.label }}
                </option>
              </select></label
            >
          </div>
          <small class="theme-field-note">切换基础模式会重置配色。</small>
          <div class="theme-edit-colors">
            <label
              v-for="field in colorFields"
              :key="field.key"
              class="theme-color-field"
              ><span>{{ field.label }}</span
              ><span
                ><input
                  type="color"
                  :aria-label="`主题${field.label}颜色`"
                  :value="colorValue(field)"
                  @input="changeColor(field.key, $event)"
                /><code>{{ colorValue(field) }}</code></span
              ></label
            >
          </div>
          <details class="theme-extra-colors">
            <summary>更多颜色</summary>
            <div class="theme-edit-colors">
              <label
                v-for="field in extraColorFields"
                :key="field.key"
                class="theme-color-field"
                ><span>{{ field.label }}</span
                ><span
                  ><input
                    type="color"
                    :aria-label="`主题${field.label}颜色`"
                    :value="colorValue(field)"
                    @input="changeColor(field.key, $event)"
                  /><code>{{ colorValue(field) }}</code></span
                ></label
              >
            </div>
          </details>
          <label class="theme-radius-field"
            ><span
              >圆角 <output>{{ draft.radius ?? 20 }} px</output></span
            ><input
              v-model.number="draft.radius"
              type="range"
              min="0"
              max="28"
              step="1"
              aria-label="主题圆角"
          /></label>
          <div class="theme-background-field">
            <span>聊天背景图</span>
            <BackgroundMedia
              v-if="draft.background"
              :src="draft.background"
              alt="主题聊天背景"
            />
            <div>
              <button
                type="button"
                class="btn"
                @click="backgroundInput?.click()"
              >
                <ImagePlus :size="16" />{{
                  draft.background ? "更换图片" : "选择图片"
                }}</button
              ><button
                v-if="draft.background"
                type="button"
                class="custom-theme-link"
                @click="delete draft.background"
              >
                移除图片
              </button>
            </div>
            <input
              ref="backgroundInput"
              class="sr-only"
              type="file"
              :accept="BACKGROUND_ACCEPT"
              aria-label="主题背景图片文件"
              @change="uploadBackground"
            />
            <small class="theme-field-note">单个聊天设置的背景优先显示。</small>
          </div>
        </fieldset>
        <p v-if="error" class="theme-edit-error" role="alert">{{ error }}</p>
      </form>
      <template #footer
        ><button
          type="button"
          class="btn"
          :disabled="busy"
          @click="closeEditor"
        >
          取消</button
        ><button
          type="submit"
          class="btn primary"
          :form="formId"
          :disabled="busy"
        >
          {{ busy ? "正在处理…" : "保存并应用" }}
        </button></template
      >
    </AppDialog>
  </section>
</template>

<style scoped>
.custom-theme-section {
  display: grid;
  gap: 16px;
  min-width: 0;
  padding: 0;
}
.custom-theme-library {
  display: grid;
  gap: 14px;
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--panel);
}
.custom-theme-heading,
.custom-theme-heading > div {
  display: flex;
  align-items: center;
  gap: 10px;
}
.custom-theme-heading {
  justify-content: space-between;
  min-height: 32px;
  margin: 0;
}
.custom-theme-heading strong {
  font-size: calc(14px * var(--ui-font-scale, 1));
  font-weight: 500;
}
.custom-theme-heading small {
  color: var(--muted);
  font-size: 11px;
}
.custom-theme-toolbar {
  display: grid;
  min-width: 0;
  padding-inline: 16px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--panel);
}
.custom-theme-entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-width: 0;
  min-height: 56px;
  padding: 12px 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  text-align: left;
  font-size: calc(15px * var(--ui-font-scale, 1));
  cursor: pointer;
}
.custom-theme-entry + .custom-theme-entry {
  border-top: 1px solid var(--line);
}
.custom-theme-entry svg {
  color: var(--muted);
}
.custom-theme-entry:disabled {
  opacity: 0.5;
}
.custom-theme-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 40px;
  padding: 4px;
  border: 0;
  background: transparent;
  color: var(--ink);
  font-size: 12px;
}
.custom-theme-link:hover {
  color: var(--accent);
}
.custom-theme-link:disabled {
  opacity: 0.5;
}
.custom-theme-empty,
.custom-theme-status {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
}
.custom-theme-list {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 24px 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.custom-theme-item {
  position: relative;
  display: grid;
  gap: 8px;
  align-content: start;
  justify-items: center;
  min-width: 0;
  padding: 0;
}
.custom-theme-name {
  display: -webkit-box;
  width: 100%;
  min-height: 2.8em;
  overflow: hidden;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  text-align: center;
  line-height: 1.4;
  font-size: calc(13px * var(--ui-font-scale, 1));
  font-weight: 500;
}
.custom-theme-use {
  min-width: min(72px, 100%);
  min-height: 44px;
  padding: 6px 14px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--panel);
  color: var(--ink);
  font-size: calc(13px * var(--ui-font-scale, 1));
  cursor: pointer;
}
.is-active .custom-theme-use {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}
.custom-theme-menu {
  position: absolute;
  top: 4px;
  right: 4px;
}
.custom-theme-menu > summary {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 50%;
  background: var(--surface-float);
  color: var(--ink);
  list-style: none;
  cursor: pointer;
}
.custom-theme-menu > summary::-webkit-details-marker {
  display: none;
}
.custom-theme-actions {
  position: absolute;
  top: 36px;
  right: 0;
  z-index: 2;
  display: grid;
  gap: 2px;
  width: 112px;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--panel);
  box-shadow: 0 6px 20px #00000014;
}
.custom-theme-actions .custom-theme-link {
  min-width: 0;
  min-height: 44px;
}
@media (max-width: 360px) {
  .custom-theme-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (min-width: 761px) {
  .custom-theme-list {
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  }
}
.theme-edit-form,
.theme-edit-fields {
  display: grid;
  gap: 16px;
  min-width: 0;
}
.theme-edit-fields {
  margin: 0;
  padding: 0;
  border: 0;
}
.theme-edit-preview {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px;
  color: var(--ink);
  background-color: var(--bg);
  background-image: var(--custom-theme-background);
  background-size: cover;
  background-position: center;
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
}
.theme-preview-video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  z-index: -1;
}
.theme-preview-title {
  align-self: center;
  font-size: 12px;
}
.theme-preview-bubble {
  max-width: 90%;
  padding: 9px 12px;
  border-radius: var(--radius-message);
  font-size: 12px;
}
.theme-preview-bubble.companion {
  align-self: flex-start;
  background: var(--chat-message);
}
.theme-preview-bubble.self {
  align-self: flex-end;
  background: var(--chat-self);
}
.theme-preview-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.theme-preview-toggle input {
  accent-color: var(--accent);
}
.theme-edit-field {
  display: grid;
  gap: 7px;
  min-width: 0;
  font-size: 12px;
}
.theme-edit-field input,
.theme-edit-field select {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--panel);
  color: var(--ink);
}
.theme-edit-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.theme-field-note {
  color: var(--muted);
  font-size: 11px;
  line-height: 1.6;
}
.theme-edit-row + .theme-field-note {
  margin-top: -10px;
}
.theme-edit-colors {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.theme-color-field {
  display: grid;
  gap: 7px;
  min-width: 0;
  font-size: 12px;
}
.theme-color-field > span:last-child {
  display: flex;
  align-items: center;
  gap: 8px;
}
.theme-color-field input {
  width: 42px;
  height: 38px;
  padding: 3px;
  flex-shrink: 0;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
}
.theme-color-field code {
  font-size: 11px;
  color: var(--muted);
}
.theme-extra-colors summary {
  font-size: 12px;
}
.theme-extra-colors[open] .theme-edit-colors {
  margin-top: 12px;
}
.theme-radius-field {
  display: grid;
  gap: 8px;
  font-size: 12px;
}
.theme-radius-field > span {
  display: flex;
  justify-content: space-between;
}
.theme-radius-field output {
  color: var(--muted);
}
.theme-radius-field input {
  width: 100%;
  min-height: 28px;
  margin: 0;
  accent-color: var(--accent);
}
.theme-background-field {
  display: grid;
  gap: 10px;
  font-size: 12px;
}
.theme-background-field :is(img, video) {
  width: 100%;
  max-height: 150px;
  object-fit: cover;
  border-radius: 12px;
}
.theme-background-field > div {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}
.theme-edit-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
}
@media (max-width: 380px) {
  .theme-color-field > span:last-child {
    gap: 5px;
  }
  .theme-color-field code {
    font-size: 10px;
  }
}
</style>
