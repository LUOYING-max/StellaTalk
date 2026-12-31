<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref } from "vue";
import { Bell, ChevronDown } from "lucide-vue-next";
import {
  ensureNativeTaskPermission,
  getNativeTaskStatus,
  isNativeTaskPlatform,
  syncNativeTasks,
  type NativeTaskStatus,
} from "../core/platform/native-tasks";
import { useWorkspaceStore } from "../stores/workspace";
import { openBackgroundAppSettings } from "../core/platform/background";
import {
  getTaskNotificationStatus,
  openTaskNotificationSettings,
  type TaskNotificationStatus,
} from "../core/platform/notifications";

const store = useWorkspaceStore();
const preview = inject("stellatalk:swipe-preview", false);
const supported = isNativeTaskPlatform();
const status = ref<NativeTaskStatus>();
const notificationStatus = ref<TaskNotificationStatus>();
const busy = ref(false);
const error = ref("");
let active = true;
const ready = computed(
  () =>
    status.value?.supported &&
    status.value.exactAlarmAllowed &&
    status.value.notificationAllowed &&
    notificationStatus.value?.permission === "granted",
);
const statusLabel = computed(() => {
  if (!ready.value) return "需要授权";
  if (status.value?.lastError) return "运行需要检查";
  if (notificationStatus.value?.headsUpEnabled === false) return "横幅未开启";
  return notificationStatus.value?.headsUpEnabled ? "已就绪" : "待确认横幅";
});
const scheduleModeLabel = computed(() => {
  if (status.value?.scheduleMode === "alarmClock") return "系统闹钟提醒";
  if (status.value?.scheduleMode === "exactAllowWhileIdle")
    return "标准定时提醒";
  return "待确认";
});
const batteryOptimizationLabel = computed(() => {
  if (status.value?.batteryOptimizationExempt === true) return "已豁免";
  if (status.value?.batteryOptimizationExempt === false) return "未豁免";
  return "待确认";
});
const executionError = computed(() => {
  const code = status.value?.lastError;
  if (!code) return "";
  const messages: Record<string, string> = {
    TASK_START_FAILED:
      "系统未能启动后台执行服务，请检查手机的自启动和后台运行限制。",
    TASK_EXECUTION_FAILED: "后台执行发生错误，请查看运行记录中的失败原因。",
    EXECUTION_TIMEOUT: "后台执行超过时间上限，已停止。",
    SYSTEM_TIMEOUT: "系统终止了后台执行，请查看运行记录。",
    PERMISSION_REQUIRED: "通知或闹钟权限已关闭，请重新授权。",
    EXACT_ALARM_REQUIRED: "系统闹钟权限已关闭，请重新授权。",
    NOTIFICATION_DELIVERY_FAILED:
      "本次任务的系统通知未能投递，请检查通知权限和聊天消息频道设置。",
    NOTIFICATION_FAILED:
      "本次任务的系统通知未能投递，请检查通知权限和聊天消息频道设置。",
    NOTIFICATION_REQUIRED: "系统消息通知已关闭，请重新允许通知。",
    RESTORE_FAILED: "系统未能恢复任务计划，请重新登记任务。",
    SYNC_FAILED: "任务未能登记到系统，请重新登记任务。",
    RECOVERY_SCHEDULE_FAILED:
      "系统未能登记任务恢复闹钟，请检查闹钟权限并重新登记任务。",
    RESCHEDULE_FAILED:
      "系统未能登记后续任务闹钟，请检查闹钟权限并重新登记任务。",
    AI_REQUEST_FAILED: "系统已触发任务，但 AI 请求失败，请查看运行记录。",
    TASK_SKIPPED: "系统已触发任务，但本次执行被按错过策略跳过。",
    MISSED: "系统唤醒任务时已超过计划时间，本次执行被按错过策略跳过。",
    CREDENTIAL_LOCKED: "本机凭据无法恢复，请重新输入 API Key 后重试。",
    CONFIGURATION: "任务的角色、群聊成员或 AI 连接配置不完整，请检查任务设置。",
    INVALID_URL: "后台任务需要有效的 HTTPS 服务地址，请检查 AI 连接配置。",
    AUTH: "AI 服务拒绝了当前 API Key，请检查连接配置。",
    MODEL_NOT_FOUND: "任务使用的模型不可用或尚未开通，请检查模型配置。",
    RATE_LIMIT: "AI 服务请求过于频繁或额度不足，请稍后在运行记录中重试。",
    TIMEOUT: "后台 AI 请求超时，请查看运行记录后重试。",
    CANCELLED: "本次后台任务已停止，请查看运行记录。",
    CONTEXT_LENGTH: "任务上下文过长，请缩短任务提示词或角色设定。",
    EMPTY_RESPONSE: "AI 服务没有返回回复正文，请检查模型并在运行记录中重试。",
    INVALID_RESPONSE: "AI 服务返回了无法识别的响应，请检查连接协议。",
    RESPONSE_TOO_LARGE: "AI 服务响应过大，本次后台执行已停止。",
    NETWORK: "后台任务无法连接 AI 服务，请检查网络和服务地址。",
    PROVIDER: "AI 服务返回错误，请查看运行记录并检查连接配置。",
    WORKER_DESTROYED: "后台执行服务已被系统终止，请查看运行记录。",
  };
  return (
    messages[code] || "系统记录了后台执行异常，请查看运行记录并检查系统设置。"
  );
});
function executionTime(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value) || value <= 0)
    return "尚无记录";
  try {
    return new Date(value).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return "时间无效";
  }
}
async function refresh() {
  if (!supported || preview || !active || busy.value) return;
  busy.value = true;
  try {
    const [next, notification] = await Promise.all([
      getNativeTaskStatus(),
      getTaskNotificationStatus(),
    ]);
    if (active) {
      status.value = next;
      notificationStatus.value = notification;
      error.value = "";
    }
  } catch (cause) {
    if (active)
      error.value =
        cause instanceof Error ? cause.message : "无法读取定时提醒状态。";
  } finally {
    if (active) busy.value = false;
  }
}
async function enable() {
  if (!supported || preview || !active || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    if (!(await ensureNativeTaskPermission(() => active && !preview))) return;
    if (!(await syncNativeTasks()))
      throw new Error("系统定时任务正在更新，请重试。");
    const [next, notification] = await Promise.all([
      getNativeTaskStatus(),
      getTaskNotificationStatus(),
    ]);
    if (!active) return;
    status.value = next;
    notificationStatus.value = notification;
    await store.refresh();
    if (active) store.notify("系统定时任务已登记。", "success");
  } catch (cause) {
    if (active)
      error.value =
        cause instanceof Error ? cause.message : "定时提醒未开启，请重试。";
  } finally {
    if (active) busy.value = false;
  }
}
async function notificationSettings() {
  if (!supported || preview || !active || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    if (!(await openTaskNotificationSettings()) && active)
      error.value = "无法打开通知设置，请在系统应用设置中允许聊天消息横幅。";
  } finally {
    if (active) busy.value = false;
  }
}
async function appSettings() {
  if (!supported || preview || !active || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    if (!(await openBackgroundAppSettings()) && active)
      error.value =
        "无法打开应用后台设置，请在手机系统设置中打开樱绊的应用详情，检查耗电管理。";
  } finally {
    if (active) busy.value = false;
  }
}
const onVisible = () => {
  if (!document.hidden) void refresh();
};
onMounted(() => {
  void refresh();
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("focus", onVisible);
});
onBeforeUnmount(() => {
  active = false;
  document.removeEventListener("visibilitychange", onVisible);
  window.removeEventListener("focus", onVisible);
});
</script>

<template>
  <details
    v-if="supported"
    class="native-task-settings"
    aria-label="系统定时提醒"
  >
    <summary class="native-task-heading">
      <strong><Bell :size="16" /> 系统定时提醒</strong>
      <span :class="{ ready }" role="status">{{ statusLabel }}</span>
      <ChevronDown :size="15" class="native-task-chevron" />
    </summary>
    <div class="native-task-body">
      <p v-if="status">
        通知：{{ status.notificationAllowed ? "已允许" : "未允许" }} ·
        闹钟和提醒：{{ status.exactAlarmAllowed ? "已允许" : "未允许" }}
      </p>
      <p
        v-if="ready && notificationStatus?.headsUpEnabled === false"
        role="alert"
      >
        聊天消息横幅未开启。
      </p>
      <p v-else-if="ready && notificationStatus?.headsUpEnabled === undefined">
        横幅状态待确认。
      </p>
      <p v-if="executionError" class="native-task-error" role="alert">
        {{ executionError }}
        <span v-if="status?.lastErrorAt"
          >（{{ executionTime(status.lastErrorAt) }}）</span
        >
      </p>
      <dl
        v-if="status"
        class="native-task-diagnostics"
        aria-label="后台执行记录"
      >
        <div>
          <dt>任务提醒方式</dt>
          <dd>{{ scheduleModeLabel }}</dd>
        </div>
        <div>
          <dt>系统电池优化</dt>
          <dd>{{ batteryOptimizationLabel }}</dd>
        </div>
        <div v-if="status.pendingTasks !== undefined">
          <dt>系统登记任务</dt>
          <dd>{{ status.pendingTasks }} 项</dd>
        </div>
        <div v-if="status.running">
          <dt>当前状态</dt>
          <dd>正在后台执行</dd>
        </div>
        <div>
          <dt>最近到点唤醒</dt>
          <dd>{{ executionTime(status.lastAlarmAt) }}</dd>
        </div>
        <div>
          <dt>最近开始执行</dt>
          <dd>{{ executionTime(status.lastStartedAt) }}</dd>
        </div>
        <div>
          <dt>最近执行结束</dt>
          <dd>{{ executionTime(status.lastCompletedAt) }}</dd>
        </div>
        <div>
          <dt>最近通知投递</dt>
          <dd>{{ executionTime(status.lastNotificationAt) }}</dd>
        </div>
      </dl>
      <p v-if="error" class="native-task-error" role="alert">{{ error }}</p>
      <div class="native-task-actions">
        <button
          class="btn primary native-task-enable"
          :disabled="busy || preview"
          @click="enable"
        >
          {{ ready ? "重新登记任务" : "允许定时提醒" }}
        </button>
        <button
          class="btn secondary"
          :disabled="busy || preview"
          @click="appSettings"
        >
          应用后台设置
        </button>
        <button
          class="btn secondary"
          :disabled="busy || preview"
          @click="notificationSettings"
        >
          通知横幅设置
        </button>
      </div>
    </div>
  </details>
</template>

<style scoped>
.native-task-settings {
  min-width: 0;
  margin-bottom: calc(16px * var(--ui-space-scale, 1));
  border-bottom: 1px solid var(--line);
}
.native-task-heading,
.native-task-heading strong {
  display: flex;
  align-items: center;
  gap: calc(8px * var(--ui-space-scale, 1));
}
.native-task-heading {
  justify-content: space-between;
  min-height: 44px;
  padding: 8px 0;
  list-style: none;
  cursor: pointer;
}
.native-task-heading::-webkit-details-marker {
  display: none;
}
.native-task-heading strong {
  margin-right: auto;
  font-size: calc(14px * var(--ui-font-scale, 1));
  font-weight: 600;
}
.native-task-heading > span {
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.native-task-heading > span.ready {
  color: var(--accent);
}
.native-task-chevron {
  color: var(--muted);
}
.native-task-settings[open] .native-task-chevron {
  transform: rotate(180deg);
}
.native-task-body {
  padding-bottom: calc(16px * var(--ui-space-scale, 1));
}
.native-task-settings p {
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
  line-height: 1.65;
  margin: 8px 0;
}
.native-task-diagnostics {
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
  margin: 12px 0 0;
}
.native-task-diagnostics div {
  display: flex;
  justify-content: space-between;
  gap: calc(12px * var(--ui-space-scale, 1));
  padding: 8px 0;
  border-top: 1px solid var(--line);
}
.native-task-diagnostics dd {
  margin: 0;
  text-align: right;
}
.native-task-settings .native-task-error {
  color: var(--danger);
}
.native-task-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: calc(8px * var(--ui-space-scale, 1));
  margin-top: calc(12px * var(--ui-space-scale, 1));
}
.native-task-actions .btn {
  min-width: 0;
  min-height: 40px;
  justify-content: center;
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.native-task-enable {
  grid-column: 1 / -1;
}
@media (max-width: 760px) {
  .native-task-actions .btn {
    min-height: 44px;
  }
}
</style>
