<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref } from "vue";
import { Activity, ExternalLink, RefreshCw } from "lucide-vue-next";
import {
  backgroundRuntime,
  disableBackgroundExecution,
  enableBackgroundExecution,
  openBackgroundAppSettings,
  openBackgroundBatterySettings,
  refreshBackgroundStatus,
} from "../core/platform/background";
import { useWorkspaceStore } from "../stores/workspace";

const store = useWorkspaceStore();
const preview = inject("stellatalk:swipe-preview", false);
const refreshing = ref(false);
const settingsBusy = ref(false);
let active = true;
let sequence = 0;
const statusText = computed(() => {
  if (!backgroundRuntime.supported) return "当前环境不支持";
  if (backgroundRuntime.busy) return "正在更新…";
  if (backgroundRuntime.running) return "后台运行中";
  if (backgroundRuntime.enabled) return "后台运行已停止，请重新开启";
  return "未开启";
});
const busy = computed(
  () => backgroundRuntime.busy || refreshing.value || settingsBusy.value,
);
const stopReason = computed(() => {
  const reasons: Record<string, string> = {
    user_stopped: "你已停止后台运行。",
    activity_destroyed: "应用页面已被结束，请重新开启后台运行。",
    bridge_detached: "后台页面连接已断开，请重新开启。",
    bridge_destroyed: "应用页面已被结束，请重新开启后台运行。",
    task_removed: "应用已从最近任务中移除，请重新开启后台运行。",
    heartbeat_timeout: "后台心跳已中断，服务已停止，请重新开启。",
    notification_unavailable: "系统通知已关闭或不可用，请允许通知后重新开启。",
    wake_lock_failed: "无法保持设备运行，请检查电池与后台限制。",
    start_failed: "后台运行启动失败，请检查系统设置后重试。",
    start_cancelled: "本次后台启动已取消，可重新开启。",
    start_timeout: "后台运行启动超时，请重新开启。",
    foreground_required: "请返回应用前台后重新开启后台运行。",
    service_destroyed: "后台服务已被系统停止，请重新开启。",
    system_timeout: "后台运行达到系统时间限制，请重新开启。",
  };
  return backgroundRuntime.lastStopReason
    ? reasons[backgroundRuntime.lastStopReason] ||
        "后台运行已停止，请检查系统设置后重试。"
    : "";
});

async function refresh() {
  if (refreshing.value) return;
  const request = ++sequence;
  refreshing.value = true;
  try {
    await refreshBackgroundStatus();
  } catch {
    // The shared runtime exposes the readable error beside the actual state.
  } finally {
    if (active && request === sequence) refreshing.value = false;
  }
}

async function toggle(event: Event) {
  const input = event.target as HTMLInputElement;
  const enable = input.checked;
  input.checked = backgroundRuntime.running;
  if (busy.value || preview) return;
  try {
    if (enable) await enableBackgroundExecution();
    else await disableBackgroundExecution();
    if (active)
      store.notify(enable ? "后台运行已开启。" : "后台运行已停止。", "success");
  } catch (error) {
    if (active)
      store.notify(
        error instanceof Error ? error.message : "后台运行设置更新失败。",
        "error",
      );
  }
}

async function openSettings(kind: "battery" | "app") {
  if (busy.value || preview) return;
  settingsBusy.value = true;
  try {
    const opened =
      kind === "battery"
        ? await openBackgroundBatterySettings()
        : await openBackgroundAppSettings();
    if (active && !opened)
      store.notify("未能打开系统设置，请在系统应用设置中手动调整。", "error");
  } finally {
    if (active) settingsBusy.value = false;
  }
}

async function disableRestore() {
  if (busy.value || preview) return;
  try {
    await disableBackgroundExecution();
    if (active) store.notify("后台运行已关闭。", "success");
  } catch (error) {
    if (active)
      store.notify(
        error instanceof Error ? error.message : "后台运行关闭失败。",
        "error",
      );
  }
}

onMounted(() => {
  if (!preview) void refresh();
});
onBeforeUnmount(() => {
  active = false;
  sequence++;
});
</script>

<template>
  <section class="background-execution" aria-label="聊天后台保活">
    <div class="background-heading">
      <h3><Activity :size="16" />聊天后台保活</h3>
      <span class="background-status" role="status">{{ statusText }}</span>
    </div>
    <div class="toggle-row">
      <label for="background-execution-enabled">
        <strong>保持聊天运行</strong>
        <p>切换应用或锁屏后尽量继续聊天，会增加耗电。定时任务无需开启此项。</p>
      </label>
      <input
        id="background-execution-enabled"
        type="checkbox"
        :checked="backgroundRuntime.running"
        :disabled="busy || !backgroundRuntime.supported || preview"
        @change="toggle"
      />
    </div>
    <template v-if="backgroundRuntime.supported">
      <p
        v-if="!backgroundRuntime.running && stopReason"
        class="background-help"
      >
        {{ stopReason }}
      </p>
      <p v-if="!backgroundRuntime.notificationAllowed" class="background-help">
        需允许系统通知后才能开启。
      </p>
      <p class="background-help">
        电池：{{
          backgroundRuntime.batteryOptimizationsIgnored
            ? "已允许不受限运行"
            : "尚未允许不受限运行"
        }}
      </p>
      <div class="background-actions">
        <button
          v-if="backgroundRuntime.enabled && !backgroundRuntime.running"
          class="btn secondary"
          :disabled="busy || preview"
          @click="disableRestore"
        >
          关闭后台恢复
        </button>
        <button
          class="btn secondary"
          :disabled="busy || preview"
          @click="openSettings('battery')"
        >
          <ExternalLink :size="15" />电池优化设置
        </button>
        <button
          class="btn secondary"
          :disabled="busy || preview"
          @click="openSettings('app')"
        >
          <ExternalLink :size="15" />应用与通知设置
        </button>
        <button
          class="btn secondary"
          :disabled="busy || preview"
          @click="refresh"
        >
          <RefreshCw :size="15" />刷新状态
        </button>
      </div>
      <details class="background-details">
        <summary>运行限制</summary>
        <p class="background-help">
          开启后显示常驻通知。系统强行停止应用、关机或结束进程后，需重新打开应用。
        </p>
        <p class="background-help">
          Android 安装版切到后台不会主动取消 AI
          回复；“切到后台时停止生成”仅在网页版生效。
        </p>
        <p class="background-help">
          停止聊天保活不会删除或暂停系统定时任务，也不会取消当前正常聊天。
        </p>
      </details>
    </template>
    <p v-else class="background-help">
      仅 Android 安装版支持。网页版需保持页面运行。
    </p>
    <p v-if="backgroundRuntime.error" class="background-warning" role="alert">
      {{ backgroundRuntime.error }}
    </p>
  </section>
</template>

<style scoped>
.background-execution {
  min-width: 0;
}
.background-heading,
.background-heading h3 {
  display: flex;
  align-items: center;
  gap: 8px;
}
.background-heading {
  justify-content: space-between;
  flex-wrap: wrap;
}
.background-heading h3 {
  margin: 0;
  font-size: calc(14px * var(--ui-font-scale, 1));
  font-weight: 600;
}
.background-status {
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.background-execution .toggle-row {
  margin-top: 0;
  padding: calc(14px * var(--ui-space-scale, 1)) 0;
  border-top: 0;
}
.background-execution .toggle-row p {
  max-width: 42em;
  font-size: calc(12px * var(--ui-font-scale, 1));
  line-height: 1.6;
}
.background-help,
.background-warning {
  margin: 8px 0;
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
  line-height: 1.65;
}
.background-warning {
  color: var(--danger);
}
.background-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: calc(8px * var(--ui-space-scale, 1));
  margin-top: calc(12px * var(--ui-space-scale, 1));
}
.background-actions .btn {
  min-width: 0;
  min-height: 40px;
  justify-content: center;
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.background-actions .btn:last-child:nth-child(odd) {
  grid-column: 1 / -1;
}
.background-details {
  margin-top: calc(14px * var(--ui-space-scale, 1));
  border-top: 1px solid var(--line);
}
.background-details summary {
  display: flex;
  align-items: center;
  min-height: 40px;
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
  cursor: pointer;
  list-style: none;
}
.background-details summary::after {
  content: "+";
  margin-left: auto;
}
.background-details[open] summary::after {
  content: "−";
}
.background-details summary::-webkit-details-marker {
  display: none;
}
@media (max-width: 760px) {
  .background-actions .btn,
  .background-details summary {
    min-height: 44px;
  }
}
</style>
