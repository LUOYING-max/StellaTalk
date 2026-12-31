<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch } from "vue";
import { activeAccountId } from "../data/db";
import { authState } from "../core/auth/session";
import {
  dailyMemoryRuntime,
  getDailyMemorySettings,
  scanDailyMemories,
  setDailyMemoryEnabled,
  type DailyMemorySettings,
} from "../core/memory/daily";

const props = withDefaults(
  defineProps<{ personaId: string; disabled?: boolean; compact?: boolean }>(),
  { disabled: false },
);
const emit = defineEmits<{ written: [] }>();
const preview = inject("stellatalk:swipe-preview", false);
const settings = ref<DailyMemorySettings>();
const loading = ref(false);
const busy = ref(false);
const error = ref("");
let active = true;
let revision = 0;
const account = computed(
  () =>
    `${authState.status}:${authState.user?.id ?? ""}:${authState.accessToken ?? ""}`,
);
const failure = computed(
  () => error.value || settings.value?.error || dailyMemoryRuntime.error || "",
);
const unavailable = computed(
  () =>
    props.disabled || preview || loading.value || busy.value || !settings.value,
);
function scope() {
  return {
    personaId: props.personaId,
    account: account.value,
    databaseAccount: activeAccountId(),
    revision,
  };
}
function current(snapshot: ReturnType<typeof scope>) {
  return (
    active &&
    snapshot.personaId === props.personaId &&
    snapshot.account === account.value &&
    snapshot.databaseAccount === activeAccountId() &&
    snapshot.revision === revision
  );
}
async function refresh(reset = false) {
  if (preview || !active || busy.value) return;
  if (reset) {
    settings.value = undefined;
    error.value = "";
  }
  revision++;
  const snapshot = scope();
  loading.value = true;
  try {
    const next = await getDailyMemorySettings(snapshot.personaId);
    if (!current(snapshot)) return;
    const previousWrite = settings.value?.lastWrittenAt;
    settings.value = next;
    error.value = "";
    if (next.lastWrittenAt && previousWrite !== next.lastWrittenAt)
      emit("written");
  } catch (cause) {
    if (current(snapshot))
      error.value =
        cause instanceof Error ? cause.message : "暂时无法读取自动记忆设置。";
  } finally {
    if (current(snapshot)) loading.value = false;
  }
}
async function enable(event: Event) {
  if (unavailable.value) return;
  const enabled = (event.target as HTMLInputElement).checked;
  revision++;
  const snapshot = scope();
  busy.value = true;
  error.value = "";
  try {
    await setDailyMemoryEnabled(snapshot.personaId, enabled);
    if (!current(snapshot)) return;
    const next = await getDailyMemorySettings(snapshot.personaId);
    if (current(snapshot)) settings.value = next;
  } catch (cause) {
    if (current(snapshot)) {
      (event.target as HTMLInputElement).checked =
        settings.value?.enabled ?? true;
      error.value =
        cause instanceof Error ? cause.message : "自动记忆设置未保存，请重试。";
    }
  } finally {
    if (current(snapshot)) busy.value = false;
  }
}
async function retry() {
  if (unavailable.value || !settings.value?.enabled) return;
  revision++;
  const snapshot = scope();
  busy.value = true;
  error.value = "";
  let failed = false;
  try {
    await scanDailyMemories({ force: true });
    if (!current(snapshot)) return;
    emit("written");
  } catch (cause) {
    failed = true;
    if (current(snapshot))
      error.value =
        cause instanceof Error ? cause.message : "记忆暂未写入，请稍后重试。";
  } finally {
    if (current(snapshot)) {
      busy.value = false;
      if (!failed) void refresh();
    }
  }
}
watch(
  () => [props.personaId, account.value] as const,
  () => {
    revision++;
    busy.value = false;
    loading.value = false;
    void refresh(true);
  },
  { immediate: true },
);
watch(
  () => dailyMemoryRuntime.revision,
  () => void refresh(),
);
onBeforeUnmount(() => {
  active = false;
  revision++;
});
</script>

<template>
  <section
    class="daily-memory-settings"
    :class="{ 'is-compact': compact }"
    aria-label="每日自动记忆"
  >
    <label class="daily-memory-toggle">
      <span>每日自动记忆</span>
      <input
        type="checkbox"
        role="switch"
        aria-label="每日自动记忆"
        :checked="settings?.enabled ?? true"
        :disabled="unavailable"
        @change="enable"
      />
    </label>
    <p v-if="!compact">
      每天 0
      点根据已保存的聊天，整理前一天与你的相处并追加到长期记忆。应用未运行时，下次打开自动补写。
    </p>
    <p v-if="!compact" class="daily-memory-service">
      使用此伙伴的 AI 服务与模型，会消耗服务额度。
    </p>
    <div class="daily-memory-status" aria-live="polite">
      <span v-if="loading">正在读取…</span>
      <span v-else-if="busy || dailyMemoryRuntime.running">正在整理记忆…</span>
      <span v-else-if="settings?.lastWrittenDate">
        最近写入：{{ settings.lastWrittenDate }}
      </span>
      <span v-else-if="settings?.enabled">已开启，等待每日归档</span>
      <span v-else-if="settings">已关闭自动记忆，已有记忆会保留</span>
      <button
        v-if="failure && settings?.enabled"
        type="button"
        class="btn small"
        :disabled="unavailable || dailyMemoryRuntime.running"
        @click="retry"
      >
        重试补写
      </button>
      <button
        v-else-if="failure && !settings"
        type="button"
        class="btn small"
        :disabled="disabled || preview || loading || busy"
        @click="refresh(true)"
      >
        重试读取
      </button>
    </div>
    <p v-if="failure" class="error-text" role="alert">{{ failure }}</p>
  </section>
</template>

<style scoped>
.daily-memory-settings {
  padding: 14px 16px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--panel);
}
.daily-memory-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  font-size: 14px;
  font-weight: 600;
}
.daily-memory-toggle input {
  flex: 0 0 auto;
  width: 18px;
  height: 18px;
  min-height: 0;
  margin: 0;
  accent-color: var(--accent);
  cursor: pointer;
}
.daily-memory-toggle input:disabled {
  cursor: default;
}
.daily-memory-settings p {
  margin: 8px 0 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.daily-memory-settings .daily-memory-service {
  margin-top: 4px;
}
.daily-memory-status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 10px;
  color: var(--muted);
  font-size: 12px;
}
.daily-memory-settings .error-text {
  color: var(--danger);
}
.is-compact {
  padding: 14px 16px;
  border: 0;
  border-radius: 14px;
}
.is-compact .daily-memory-toggle {
  font-size: calc(14px * var(--ui-font-scale, 1));
  font-weight: 500;
}
.is-compact .daily-memory-toggle input {
  appearance: none;
  position: relative;
  width: 40px;
  height: 24px;
  border: 0;
  border-radius: 12px;
  background: color-mix(in srgb, var(--muted) 30%, var(--panel));
}
.is-compact .daily-memory-toggle input::before {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 3px #0002;
  content: "";
}
.is-compact .daily-memory-toggle input:checked {
  background: var(--accent);
}
.is-compact .daily-memory-toggle input:checked::before {
  transform: translateX(16px);
}
.is-compact .daily-memory-toggle input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.is-compact .daily-memory-toggle input:disabled {
  opacity: 0.5;
}
.is-compact .daily-memory-status {
  margin-top: 3px;
  font-size: calc(11px * var(--ui-font-scale, 1));
}
</style>
