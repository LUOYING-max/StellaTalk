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
  <section class="card form-section background-execution">
    <div class="section-heading">
      <div>
        <h2><Activity :size="17" /> 聊天后台保活（可选）</h2>
        <p>维持已打开的聊天页面；开启后会显示常驻通知。</p>
      </div>
    </div>
    <div class="toggle-row">
      <label for="background-execution-enabled">
        <strong>允许聊天后台保活</strong>
        <p>
          切换应用或锁屏后尽量继续当前聊天，会增加耗电。定时任务独立运行，无需开启此项。
        </p>
      </label>
      <input
        id="background-execution-enabled"
        type="checkbox"
        :checked="backgroundRuntime.running"
        :disabled="busy || !backgroundRuntime.supported || preview"
        @change="toggle"
      />
    </div>
    <p class="background-status" role="status">{{ statusText }}</p>
    <template v-if="backgroundRuntime.supported">
      <p
        v-if="!backgroundRuntime.running && stopReason"
        class="background-help"
      >
        {{ stopReason }}
      </p>
      <p v-if="!backgroundRuntime.notificationAllowed" class="background-help">
        开启前需要允许系统通知；权限被拒绝时不会启动后台运行。
      </p>
      <p class="background-help">
        电池设置：{{
          backgroundRuntime.batteryOptimizationsIgnored
            ? "已允许不受限运行"
            : "请在系统电池设置中允许不受限运行"
        }}。系统强行停止应用、关机或结束进程后不保证继续执行，需重新打开应用。
      </p>
      <p class="background-help">
        Android 安装版切到后台不会主动取消 AI
        回复；已有的“切到后台时停止生成”偏好仅在网页版生效。
      </p>
      <p class="background-help">
        停止聊天保活不会删除或暂停系统定时任务，也不会取消当前正常聊天。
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
    </template>
    <p v-else class="background-help">
      仅 Android
      安装版支持此功能。网页版仍需保持页面运行，无法开启原生后台服务。
    </p>
    <p v-if="backgroundRuntime.error" class="background-warning" role="alert">
      {{ backgroundRuntime.error }}
    </p>
  </section>
</template>

<style scoped>
.background-execution {
  margin-top: 20px;
}
.background-status {
  margin: 12px 0 8px;
  font-weight: 600;
}
.background-help,
.background-warning {
  margin: 8px 0;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.65;
}
.background-warning {
  color: var(--danger);
}
.background-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 14px;
}
</style>
