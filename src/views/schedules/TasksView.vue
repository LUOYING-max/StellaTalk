<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref } from "vue";
import { Capacitor } from "@capacitor/core";
import {
  ArrowUpRight,
  Bell,
  CalendarClock,
  Check,
  Clock3,
  Edit3,
  History,
  Play,
  Plus,
  Trash2,
} from "lucide-vue-next";
import { ElMessageBox } from "element-plus";
import { useWorkspaceStore } from "../../stores/workspace";
import { repository } from "../../data/repositories";
import {
  nextOccurrence,
  runScheduleNow,
  scanDueTasks,
  schedulerRuntime,
} from "../../core/scheduler";
import type { Schedule, ScheduleRun } from "../../data/models";
import {
  getSystemNotificationPermission,
  requestSystemNotificationPermission,
  type SystemNotificationPermission,
} from "../../core/platform/notifications";
import { ensureTaskBackgroundPermission } from "../../core/platform/task-background-permission";
import { syncNativeTasks } from "../../core/platform/native-tasks";
import { saveScheduledTask } from "../../core/scheduler/persistence";
import NativeTaskSettings from "../../components/NativeTaskSettings.vue";
import { isFinishedScheduleRun } from "../../data/repositories/schedule-run-history";

const store = useWorkspaceStore();
const preview = inject("stellatalk:swipe-preview", false);
const pending = ref("");
const scanning = ref(false);
const historyBusy = ref("");
const permission = ref<SystemNotificationPermission>("default");
const notificationBusy = ref<"" | "permission">("");
const notificationMessage = ref("");
const notificationError = ref(false);
const androidNotifications =
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
let permissionRevision = 0;
let active = true;
onBeforeUnmount(() => {
  active = false;
  permissionRevision++;
});
const view = ref<"all" | "enabled">("all");
const enabledCount = computed(
  () => store.schedules.filter((schedule) => schedule.enabled).length,
);
const visibleSchedules = computed(() =>
  view.value === "enabled"
    ? store.schedules.filter((schedule) => schedule.enabled)
    : store.schedules,
);
const recentRuns = computed(() =>
  [...store.runs].sort((a, b) => b.startedAt - a.startedAt).slice(0, 10),
);
const finishedRunCount = computed(
  () => store.runs.filter(isFinishedScheduleRun).length,
);
const weekdayNames = ["日", "一", "二", "三", "四", "五", "六"];
const statusNames: Record<ScheduleRun["status"], string> = {
  pending: "等待中",
  running: "正在执行",
  success: "已完成",
  failed: "执行失败",
  skipped: "已跳过",
};
const targetName = (schedule: Schedule) =>
  schedule.targetType === "persona"
    ? store.personas.find((persona) => persona.id === schedule.targetId)
        ?.name || "角色已删除"
    : store.spaces.find((space) => space.id === schedule.targetId)?.name ||
      "群聊已删除";
const scheduleName = (id: string) =>
  store.schedules.find((schedule) => schedule.id === id)?.name ||
  "已删除的任务";
function formatDate(value: number, timezone?: string) {
  if (!Number.isFinite(value) || value <= 0) return "暂无下一次执行";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: timezone,
    }).format(value);
  } catch {
    return new Date(value).toLocaleString("zh-CN");
  }
}
const cadence = (schedule: Schedule) =>
  schedule.scheduleType === "once"
    ? "仅此一次"
    : schedule.scheduleType === "daily"
      ? `每天 ${schedule.localTime}`
      : `每周${[...schedule.weekdays]
          .sort()
          .map((day) => weekdayNames[day])
          .join("、")} ${schedule.localTime}`;

onMounted(() => {
  if (preview) return;
  void scan();
  const revision = ++permissionRevision;
  void getSystemNotificationPermission()
    .then((value) => {
      if (active && revision === permissionRevision) permission.value = value;
    })
    .catch(() => {
      if (active && revision === permissionRevision)
        permission.value = "unsupported";
    });
});
async function scan() {
  if (!active || preview || scanning.value) return;
  scanning.value = true;
  try {
    if (!store.ready) await store.init();
    await scanDueTasks();
    await store.refresh();
    if (schedulerRuntime.error) store.notify(schedulerRuntime.error, "error");
  } catch (cause) {
    store.notify(
      cause instanceof Error ? cause.message : "任务扫描失败，请稍后重试。",
      "error",
    );
  } finally {
    scanning.value = false;
  }
}
async function toggle(schedule: Schedule, enabled: boolean) {
  if (!active || preview || pending.value || notificationBusy.value) return;
  pending.value = schedule.id;
  try {
    const next = {
      ...schedule,
      weekdays: [...schedule.weekdays],
      enabled,
      updatedAt: Date.now(),
    };
    if (enabled && schedule.scheduleType !== "once")
      next.nextRunAt = nextOccurrence(next, Date.now());
    if (enabled && next.scheduleType === "once" && next.nextRunAt <= Date.now())
      throw new Error("这项一次性任务已过期，请编辑执行时间后重新启用。");
    if (enabled) {
      notificationMessage.value = "";
      notificationError.value = false;
      if (!(await ensureTaskBackgroundPermission(() => active && !preview)))
        return;
      if (
        !(await ensureNotificationPermission(
          "未获通知权限，任务未启用。",
          !androidNotifications,
        ))
      )
        return;
      next.notificationEnabled = true;
    }
    if (!active) return;
    await saveScheduledTask(next);
    await store.refresh();
    store.notify(enabled ? "任务已启用" : "任务已暂停", "success");
  } catch (cause) {
    await store.refresh().catch(() => undefined);
    if (active) {
      notificationMessage.value =
        cause instanceof Error ? cause.message : "任务更新失败。";
      notificationError.value = true;
      store.notify(notificationMessage.value, "error");
    }
  } finally {
    pending.value = "";
  }
}
function toggleFromControl(schedule: Schedule, event: Event) {
  const input = event.target as HTMLInputElement;
  const enabled = input.checked;
  // 系统授权完成并保存后才反映新状态，拒绝时开关不能误显为启用。
  input.checked = schedule.enabled;
  void toggle(schedule, enabled);
}
async function run(schedule: Schedule, retryOf?: string) {
  if (!active || preview || pending.value || notificationBusy.value) return;
  pending.value = schedule.id;
  try {
    await runScheduleNow(schedule, retryOf);
    await store.refresh();
    const latest = [...store.runs]
      .filter((item) => item.scheduleId === schedule.id)
      .sort((a, b) => b.startedAt - a.startedAt)[0];
    if (latest?.status === "failed")
      store.notify(
        latest.errorMessage || "任务执行失败，请检查连接和凭据。",
        "error",
      );
    else store.notify("任务执行已结束，可在运行记录中查看结果。", "success");
  } catch (cause) {
    store.notify(
      cause instanceof Error
        ? cause.message
        : "任务执行失败，请检查连接及已保存的 Key。",
      "error",
    );
    await store.refresh();
  } finally {
    pending.value = "";
  }
}
async function retry(runRecord: ScheduleRun) {
  const schedule = store.schedules.find(
    (item) => item.id === runRecord.scheduleId,
  );
  if (schedule) await run(schedule, runRecord.id);
}
async function deleteRun(runRecord: ScheduleRun) {
  if (
    !active ||
    preview ||
    historyBusy.value ||
    !isFinishedScheduleRun(runRecord)
  )
    return;
  historyBusy.value = runRecord.id;
  try {
    await ElMessageBox.confirm(
      `删除「${scheduleName(runRecord.scheduleId)}」的这条运行记录？聊天结果将保留。`,
      "删除运行记录",
      {
        confirmButtonText: "删除记录",
        cancelButtonText: "取消",
        type: "warning",
      },
    );
    if (!active) return;
    await repository.deleteRun(runRecord.id);
    await store.refresh();
    if (active) store.notify("运行记录已删除", "success");
  } catch (cause) {
    if (active && cause instanceof Error)
      store.notify(cause.message || "运行记录删除失败，请稍后重试。", "error");
  } finally {
    historyBusy.value = "";
  }
}
async function clearFinishedRuns() {
  if (!active || preview || historyBusy.value || !finishedRunCount.value)
    return;
  historyBusy.value = "clear";
  try {
    await ElMessageBox.confirm(
      `清空全部 ${finishedRunCount.value} 条已结束的运行记录？正在执行和等待中的记录、聊天结果将保留。`,
      "清空运行记录",
      {
        confirmButtonText: "清空记录",
        cancelButtonText: "取消",
        type: "warning",
      },
    );
    if (!active) return;
    const count = await repository.clearFinishedRuns();
    await store.refresh();
    if (active) store.notify(`已清空 ${count} 条运行记录`, "success");
  } catch (cause) {
    if (active && cause instanceof Error)
      store.notify(cause.message || "运行记录清空失败，请稍后重试。", "error");
  } finally {
    historyBusy.value = "";
  }
}
async function remove(schedule: Schedule) {
  if (!active || preview || pending.value || notificationBusy.value) return;
  try {
    await ElMessageBox.confirm(
      `删除「${schedule.name}」？之后将不再自动执行。`,
      "删除任务",
      {
        confirmButtonText: "删除任务",
        cancelButtonText: "取消",
        type: "warning",
      },
    );
  } catch {
    return;
  }
  if (!active || preview) return;
  pending.value = schedule.id;
  try {
    await repository.deleteSchedule(schedule.id);
    await syncNativeTasks();
    await store.refresh();
    store.notify("任务已删除", "success");
  } catch (cause) {
    store.notify(
      cause instanceof Error ? cause.message : "删除失败。",
      "error",
    );
  } finally {
    pending.value = "";
  }
}
async function requestNotification() {
  if (!active || preview || pending.value || notificationBusy.value) return;
  notificationBusy.value = "permission";
  try {
    if (
      await ensureNotificationPermission("未获通知权限，无法创建或启用任务。")
    ) {
      notificationMessage.value = "通知已允许。";
      store.notify(notificationMessage.value, "success");
    }
  } finally {
    if (active) notificationBusy.value = "";
  }
}
async function ensureNotificationPermission(
  failure: string,
  allowRequest = true,
) {
  if (!active || preview) return false;
  permissionRevision++;
  notificationError.value = false;
  notificationMessage.value = "";
  try {
    let current = await getSystemNotificationPermission();
    if (!active) return false;
    if (current !== "granted" && allowRequest)
      current = await requestSystemNotificationPermission();
    if (!active) return false;
    permission.value = current;
    if (current === "granted") return true;
    notificationMessage.value = `${failure}${current === "unsupported" ? " 当前环境暂不支持系统通知。" : " 请允许系统通知；已拒绝时可前往系统通知设置开启。"}`;
  } catch {
    if (active)
      notificationMessage.value = `${failure} 无法确认系统通知权限，请检查设置后重试。`;
  }
  if (active) {
    notificationError.value = true;
    store.notify(notificationMessage.value, "error");
  }
  return false;
}
</script>

<template>
  <div class="page tasks-page">
    <header class="page-heading">
      <div>
        <h1>定时任务</h1>
      </div>
      <RouterLink class="btn primary" to="/tasks/new/edit"
        ><Plus :size="17" /> 新建任务</RouterLink
      >
    </header>
    <NativeTaskSettings />
    <p v-if="notificationError" class="error-text" role="alert">
      {{ notificationMessage }}
    </p>
    <div class="section-heading task-heading">
      <div class="filter-tabs">
        <button
          :class="{ active: view === 'all' }"
          :aria-pressed="view === 'all'"
          @click="view = 'all'"
        >
          全部任务 <span>{{ store.schedules.length }}</span></button
        ><button
          :class="{ active: view === 'enabled' }"
          :aria-pressed="view === 'enabled'"
          @click="view = 'enabled'"
        >
          已启用 <span>{{ enabledCount }}</span>
        </button>
      </div>
    </div>

    <section
      v-if="!visibleSchedules.length"
      class="empty-state card empty-tasks"
    >
      <span class="empty-symbol"
        ><CalendarClock :size="30" :stroke-width="1.4"
      /></span>
      <h2>{{ view === "enabled" ? "暂无已启用任务" : "暂无任务" }}</h2>
    </section>
    <section v-else class="task-list" aria-label="定时任务">
      <article
        v-for="schedule in visibleSchedules"
        :key="schedule.id"
        class="task-card card"
        :class="{ paused: !schedule.enabled }"
      >
        <span class="task-symbol"
          ><CalendarClock
            v-if="schedule.scheduleType === 'once'"
            :size="23"
            :stroke-width="1.5" /><Clock3 v-else :size="23" :stroke-width="1.5"
        /></span>
        <div class="task-content">
          <div class="task-title">
            <h3>{{ schedule.name }}</h3>
            <span
              class="badge"
              :class="{ 'paused-badge': !schedule.enabled }"
              >{{ schedule.enabled ? "已启用" : "已暂停" }}</span
            >
          </div>
          <p class="task-prompt">{{ schedule.prompt }}</p>
          <div class="task-metadata">
            <span>{{ cadence(schedule) }}</span
            ><i>·</i><span>{{ targetName(schedule) }}</span
            ><i>·</i><span>{{ schedule.timezone }}</span>
          </div>
          <div v-if="schedule.enabled" class="next-run">
            <span></span> 下次执行：{{
              formatDate(schedule.nextRunAt, schedule.timezone)
            }}
          </div>
        </div>
        <div class="task-card-controls">
          <label
            class="switch"
            :aria-label="`${schedule.enabled ? '暂停' : '启用'}${schedule.name}`"
            ><input
              type="checkbox"
              :checked="schedule.enabled"
              :disabled="preview || !!pending || !!notificationBusy"
              @change="toggleFromControl(schedule, $event)" /><span></span
          ></label>
          <div class="task-card-actions">
            <button
              class="btn icon"
              :disabled="preview || !!pending"
              :aria-label="`立即运行${schedule.name}`"
              :title="pending === schedule.id ? '正在运行' : '立即运行'"
              @click="run(schedule)"
            >
              <Play :size="15" /></button
            ><RouterLink
              class="btn icon"
              :to="`/tasks/${schedule.id}/edit`"
              :aria-label="`编辑${schedule.name}`"
              ><Edit3 :size="15" /></RouterLink
            ><button
              class="btn icon"
              :disabled="preview || !!pending"
              :aria-label="`删除${schedule.name}`"
              @click="remove(schedule)"
            >
              <Trash2 :size="15" />
            </button>
          </div>
          <span v-if="pending === schedule.id" class="running-label"
            >处理中…</span
          >
        </div>
      </article>
    </section>

    <section class="run-history">
      <div class="section-heading">
        <div>
          <h2>运行记录</h2>
        </div>
        <button
          v-if="finishedRunCount"
          class="btn small"
          :disabled="preview || !!historyBusy || !finishedRunCount"
          aria-label="清空已结束记录"
          title="清空已结束记录"
          @click="clearFinishedRuns"
        >
          <Trash2 :size="13" />{{
            historyBusy === "clear" ? "清空中…" : "清空"
          }}
        </button>
      </div>
      <div v-if="!recentRuns.length" class="no-runs card">
        <History :size="21" :stroke-width="1.2" /><span>暂无运行记录</span>
      </div>
      <div v-else class="runs-list card">
        <article
          v-for="runRecord in recentRuns"
          :key="runRecord.id"
          class="run-row"
        >
          <span class="run-status-dot" :class="runRecord.status"
            ><Check v-if="runRecord.status === 'success'" :size="11" /><Clock3
              v-else
              :size="11"
          /></span>
          <div class="run-info">
            <strong>{{ scheduleName(runRecord.scheduleId) }}</strong
            ><span
              >{{ formatDate(runRecord.startedAt)
              }}<template v-if="runRecord.finishedAt">
                ·
                {{
                  ((runRecord.finishedAt - runRecord.startedAt) / 1000).toFixed(
                    1,
                  )
                }}
                秒</template
              ></span
            >
            <p v-if="runRecord.errorMessage" class="run-error">
              {{ runRecord.errorMessage }}
            </p>
          </div>
          <span class="run-status-label" :class="runRecord.status">{{
            statusNames[runRecord.status]
          }}</span
          ><RouterLink
            v-if="runRecord.conversationId"
            class="text-link"
            :to="`/chats/${runRecord.conversationId}`"
            >查看结果 <ArrowUpRight :size="13" /></RouterLink
          ><button
            v-else-if="
              runRecord.status === 'failed' &&
              store.schedules.some(
                (schedule) => schedule.id === runRecord.scheduleId,
              )
            "
            class="btn small secondary"
            :disabled="preview || !!pending"
            @click="retry(runRecord)"
          >
            重试
          </button>
          <button
            v-if="isFinishedScheduleRun(runRecord)"
            class="btn icon run-delete"
            :disabled="preview || !!historyBusy"
            :aria-label="`删除${scheduleName(runRecord.scheduleId)}的运行记录`"
            title="删除运行记录"
            @click="deleteRun(runRecord)"
          >
            <Trash2 :size="14" />
          </button>
        </article>
      </div>
    </section>
    <section
      v-if="!androidNotifications"
      class="notification-tip"
      aria-label="消息通知"
    >
      <Bell :size="16" />
      <strong>消息通知</strong>
      <span class="notification-value">{{
        permission === "granted"
          ? "已允许"
          : permission === "denied"
            ? "已关闭"
            : permission === "unsupported"
              ? "暂不支持"
              : "待授权"
      }}</span>
      <button
        v-if="permission !== 'granted' && permission !== 'unsupported'"
        :disabled="preview || !!notificationBusy || !!pending"
        @click="requestNotification"
      >
        {{ notificationBusy === "permission" ? "正在申请…" : "允许通知" }}
      </button>
    </section>
  </div>
</template>

<style scoped>
.tasks-page {
  max-width: 960px;
}
.page-heading > .btn {
  min-height: 44px;
  border-radius: 999px;
}
.task-heading {
  gap: calc(8px * var(--ui-space-scale, 1));
}
.filter-tabs {
  display: flex;
  gap: calc(6px * var(--ui-space-scale, 1));
  padding: 4px;
  border-radius: 999px;
  background: var(--soft);
  max-width: 100%;
}
.filter-tabs button {
  background: transparent;
  border: 1px solid transparent;
  border-radius: 999px;
  min-height: 44px;
  padding: 7px 9px;
  color: var(--muted);
  cursor: pointer;
  font: inherit;
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.filter-tabs button.active {
  background: var(--panel);
  color: var(--ink);
}
.filter-tabs span {
  margin-left: 4px;
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.task-list {
  display: flex;
  flex-direction: column;
  gap: calc(10px * var(--ui-space-scale, 1));
  margin-top: 12px;
}
.task-card {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) auto;
  align-items: flex-start;
  gap: calc(12px * var(--ui-space-scale, 1));
  padding: calc(20px * var(--ui-space-scale, 1));
  border-radius: 22px;
  min-width: 0;
}
.task-symbol {
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  background: var(--soft);
  color: var(--muted);
  border-radius: 14px;
  flex-shrink: 0;
}
.task-content {
  min-width: 0;
  flex: 1;
}
.task-title {
  display: flex;
  align-items: center;
  gap: calc(8px * var(--ui-space-scale, 1));
  flex-wrap: wrap;
}
.task-title h3 {
  margin: 0;
  font-size: calc(14px * var(--ui-font-scale, 1));
  overflow-wrap: anywhere;
}
.task-prompt {
  margin: 8px 0;
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
  line-height: 1.6;
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow-wrap: anywhere;
}
.task-metadata {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: calc(6px * var(--ui-space-scale, 1));
  font-size: calc(11px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.task-metadata i {
  font-style: normal;
}
.next-run {
  display: flex;
  align-items: center;
  gap: calc(6px * var(--ui-space-scale, 1));
  margin-top: 10px;
  font-size: calc(11px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.next-run > span {
  width: 5px;
  height: 5px;
  background: var(--accent);
  border-radius: 50%;
}
.task-card-controls {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  min-width: 0;
}
.task-card-actions {
  display: flex;
  gap: 0;
}
.task-card-actions .btn {
  width: 44px;
  min-height: 44px;
  padding: 11px;
  border-radius: 50%;
}
.switch {
  position: relative;
  display: block;
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  cursor: pointer;
}
.switch input {
  position: absolute;
  opacity: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  z-index: 1;
  cursor: inherit;
}
.switch > span {
  position: absolute;
  inset: 11px 4px;
  border-radius: 20px;
  background: var(--line);
  pointer-events: none;
}
.switch > span:after {
  content: "";
  position: absolute;
  width: 16px;
  height: 16px;
  left: 3px;
  top: 3px;
  border-radius: 50%;
  background: var(--panel);
  transition: transform 0.15s;
}
.switch input:checked + span {
  background: var(--accent);
}
.switch input:checked + span:after {
  transform: translateX(14px);
}
.switch input:focus-visible + span {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.switch:has(input:disabled) {
  opacity: 0.5;
  cursor: wait;
}
.paused-badge {
  background: var(--soft);
  color: var(--muted);
}
.running-label {
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.empty-tasks {
  margin-top: 12px;
  padding: calc(28px * var(--ui-space-scale, 1))
    calc(16px * var(--ui-space-scale, 1));
}
.empty-tasks h2 {
  margin: 0 0 14px;
  font-size: calc(15px * var(--ui-font-scale, 1));
  font-weight: 500;
}
.empty-symbol {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  margin-bottom: 8px;
  border-radius: 22px;
  color: var(--accent);
  background: var(--soft);
}
.run-history {
  margin-top: 28px;
}
.run-history .btn,
.run-history .text-link {
  min-height: 44px;
  border-radius: 999px;
}
.run-history .run-delete {
  width: 44px;
  min-width: 44px;
}
.run-history h2 {
  font-size: calc(15px * var(--ui-font-scale, 1));
  margin: 0;
}
.runs-list {
  margin-top: 12px;
  overflow: hidden;
}
.run-row {
  display: flex;
  align-items: center;
  gap: calc(10px * var(--ui-space-scale, 1));
  padding: calc(12px * var(--ui-space-scale, 1))
    calc(16px * var(--ui-space-scale, 1));
  border-bottom: 1px solid var(--line);
}
.run-row:last-child {
  border-bottom: 0;
}
.run-status-dot {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  background: var(--soft);
  border-radius: 50%;
  color: var(--muted);
  flex-shrink: 0;
}
.run-status-dot.success,
.run-status-label.success {
  color: var(--accent);
}
.run-status-dot.failed,
.run-status-label.failed,
.run-error {
  color: var(--danger);
}
.run-info {
  display: flex;
  flex-direction: column;
  gap: calc(5px * var(--ui-space-scale, 1));
  min-width: 0;
  flex: 1;
}
.run-info strong {
  font-size: calc(12px * var(--ui-font-scale, 1));
  font-weight: 500;
  overflow-wrap: anywhere;
}
.run-info > span,
.run-status-label {
  font-size: calc(11px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.run-status-label {
  white-space: nowrap;
}
.run-error {
  font-size: calc(11px * var(--ui-font-scale, 1));
  line-height: 1.6;
  margin: 0;
  overflow-wrap: anywhere;
}
.text-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--accent);
  text-decoration: none;
  font-size: calc(11px * var(--ui-font-scale, 1));
  white-space: nowrap;
}
.no-runs {
  display: flex;
  align-items: center;
  gap: calc(8px * var(--ui-space-scale, 1));
  padding: calc(18px * var(--ui-space-scale, 1))
    calc(16px * var(--ui-space-scale, 1));
  margin-top: 12px;
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.notification-tip {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  color: var(--muted);
  margin-top: 24px;
  font-size: calc(12px * var(--ui-font-scale, 1));
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--panel);
}
.notification-tip > strong {
  color: var(--ink);
  font-weight: 500;
}
.notification-value {
  margin-left: auto;
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.notification-tip button:disabled {
  opacity: 0.55;
  cursor: wait;
}
.notification-tip button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font: inherit;
  color: var(--accent);
  border: 0;
  padding: 8px 12px;
  min-height: 44px;
  border-radius: 999px;
  background: var(--soft);
  cursor: pointer;
}
@media (max-width: 760px) {
  .task-card {
    grid-template-columns: minmax(0, 1fr) 44px;
    gap: 12px;
    padding: 18px 16px;
  }
  .task-symbol {
    display: none;
  }
  .task-card-actions {
    grid-column: 1 / -1;
    flex-direction: row;
    justify-content: flex-end;
    padding-top: 8px;
    border-top: 1px solid var(--line);
  }
  .task-card-controls {
    display: contents;
  }
  .task-card-controls > .switch {
    grid-column: 2;
    grid-row: 1;
  }
  .running-label {
    grid-column: 1 / -1;
  }
  .task-heading {
    align-items: flex-start;
    flex-wrap: wrap;
  }
  .run-row {
    padding: calc(12px * var(--ui-space-scale, 1));
    gap: calc(8px * var(--ui-space-scale, 1));
    flex-wrap: wrap;
  }
  .run-info {
    min-width: 120px;
  }
}
</style>
