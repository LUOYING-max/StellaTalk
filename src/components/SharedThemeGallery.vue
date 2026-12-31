<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { Check, ChevronDown, RefreshCw } from "lucide-vue-next";
import ThemeCover from "./ThemeCover.vue";
import { authState } from "../core/auth/session";
import { publishedThemes, refreshPublishedCatalog } from "../core/catalog";
import {
  MAX_CUSTOM_THEMES,
  parseThemeFile,
  type CustomTheme,
} from "../core/themes";
import { useWorkspaceStore } from "../stores/workspace";

const store = useWorkspaceStore();
const loading = ref(false);
const saving = ref("");
const error = ref("");
const notice = ref("");
const loaded = ref(false);
const expanded = ref(false);
const visibleThemes = computed(() =>
  expanded.value ? publishedThemes.value : publishedThemes.value.slice(0, 4),
);
const accountKey = computed(() =>
  [authState.status, authState.user?.id, authState.accessToken].join("\0"),
);
let alive = true;
let generation = 0;
let request: AbortController | undefined;
watch(
  accountKey,
  () => {
    generation++;
    saving.value = "";
    error.value = "";
    notice.value = "";
  },
  { flush: "sync" },
);
onBeforeUnmount(() => {
  alive = false;
  generation++;
  request?.abort();
});
const installed = (theme: CustomTheme) =>
  (store.settings.customThemes ?? []).some(
    (item) => item.id === `shared-${theme.id}`,
  );
const active = (theme: CustomTheme) =>
  store.settings.activeCustomThemeId === `shared-${theme.id}`;
async function load() {
  request?.abort();
  const current = new AbortController();
  request = current;
  loading.value = true;
  error.value = "";
  const timeout = setTimeout(() => current.abort(), 15_000);
  try {
    await refreshPublishedCatalog("themes", current.signal);
    if (alive && !current.signal.aborted) loaded.value = true;
  } catch (cause) {
    if (alive && current === request)
      error.value =
        cause instanceof Error && !current.signal.aborted
          ? cause.message
          : "公共主题加载超时，请重试。";
  } finally {
    clearTimeout(timeout);
    if (alive && current === request) loading.value = false;
  }
}
function toggle(event: Event) {
  if (
    (event.target as HTMLDetailsElement).open &&
    !loaded.value &&
    !loading.value
  )
    void load();
}
async function install(theme: CustomTheme) {
  if (saving.value) return;
  const ticket = generation;
  saving.value = theme.id;
  error.value = "";
  notice.value = "";
  try {
    if (!alive || ticket !== generation) return;
    const copy = parseThemeFile(
      JSON.stringify({ ...theme, id: `shared-${theme.id}` }),
    );
    const themes = (store.settings.customThemes ?? []).filter(
      (item) => item.id !== copy.id,
    );
    if (themes.length >= MAX_CUSTOM_THEMES)
      throw new Error(
        `最多保存 ${MAX_CUSTOM_THEMES} 个主题，请先删除一个主题。`,
      );
    await store.setSettings({
      customThemes: [...themes, copy],
      activeCustomThemeId: copy.id,
    });
    if (alive && ticket === generation)
      notice.value = `已应用「${theme.name}」。`;
  } catch (cause) {
    if (alive && ticket === generation)
      error.value =
        cause instanceof Error ? cause.message : "主题保存失败，请重试。";
  } finally {
    if (alive && ticket === generation) saving.value = "";
  }
}
</script>

<template>
  <details class="shared-theme-gallery" @toggle="toggle">
    <summary><span>公共主题</span><ChevronDown :size="17" /></summary>
    <div class="shared-theme-body" :aria-busy="loading">
      <div class="shared-theme-toolbar">
        <button
          class="btn"
          type="button"
          :disabled="loading || !!saving"
          @click="load"
        >
          <RefreshCw :size="14" />刷新
        </button>
      </div>
      <p v-if="loading" role="status">正在读取公共主题…</p>
      <p v-if="error" class="shared-theme-error" role="alert">{{ error }}</p>
      <p v-if="notice" role="status">{{ notice }}</p>
      <p v-if="loaded && !loading && !publishedThemes.length">
        暂时没有已发布的公共主题。
      </p>
      <ul v-if="!loading" class="shared-theme-list">
        <li
          v-for="theme in visibleThemes"
          :key="theme.id"
          :class="{ 'is-active': active(theme) }"
        >
          <ThemeCover class="shared-theme-cover" :theme="theme" />
          <div class="shared-theme-info">
            <strong :title="theme.name">{{ theme.name }}</strong>
            <button
              class="btn"
              type="button"
              :disabled="!!saving"
              :aria-pressed="active(theme)"
              :aria-label="`${installed(theme) ? '更新并应用' : '保存并应用'}公共主题 ${theme.name}`"
              @click="install(theme)"
            >
              <Check v-if="active(theme) && saving !== theme.id" :size="13" />{{
                saving === theme.id
                  ? "保存中…"
                  : active(theme)
                    ? "已使用"
                    : "设置"
              }}
            </button>
          </div>
        </li>
      </ul>
      <button
        v-if="publishedThemes.length > 4"
        class="btn"
        type="button"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        {{
          expanded ? "收起主题" : `展开全部 ${publishedThemes.length} 个主题`
        }}
      </button>
    </div>
  </details>
</template>

<style scoped>
.shared-theme-gallery {
  min-width: 0;
  margin: 0;
  padding: 12px 16px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
}
summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  cursor: pointer;
  list-style: none;
  min-height: 44px;
}
summary::-webkit-details-marker {
  display: none;
}
summary > span {
  font-weight: 600;
}
summary small {
  display: block;
  margin-top: 4px;
  color: var(--muted);
  font-size: 12px;
  font-weight: 400;
}
details[open] summary > svg {
  transform: rotate(180deg);
}
.shared-theme-body {
  display: grid;
  gap: 14px;
  padding-top: 14px;
  padding-bottom: 4px;
}
.shared-theme-toolbar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  font-size: 12px;
  color: var(--muted);
}
.shared-theme-toolbar .btn {
  flex-shrink: 0;
}
.shared-theme-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(140px, 100%), 1fr));
  align-items: start;
  gap: 18px 14px;
  list-style: none;
  padding: 0;
  margin: 0;
}
.shared-theme-list li {
  min-width: 0;
}
.shared-theme-cover {
  width: 100%;
}
.shared-theme-list .is-active .shared-theme-cover {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.shared-theme-info {
  display: grid;
  justify-items: center;
  gap: 7px;
  min-width: 0;
  padding-top: 9px;
  text-align: center;
}
.shared-theme-info strong {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  min-height: 2.9em;
  max-width: 100%;
  overflow: hidden;
  overflow-wrap: anywhere;
  font-size: 12px;
  line-height: 1.45;
  font-weight: 500;
}
.shared-theme-info .btn {
  width: auto;
  min-width: min(72px, 100%);
  max-width: 100%;
  min-height: 44px;
  gap: 4px;
  padding: 6px 14px;
  border-radius: 999px;
  font-size: calc(13px * var(--ui-font-scale, 1));
}
.shared-theme-list .is-active .shared-theme-info .btn {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--soft);
}
.shared-theme-error {
  color: var(--danger);
}
.shared-theme-body > p {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}
@media (max-width: 760px) {
  .shared-theme-list {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px 10px;
  }
}
@media (max-width: 360px) {
  .shared-theme-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px 12px;
  }
}
</style>
