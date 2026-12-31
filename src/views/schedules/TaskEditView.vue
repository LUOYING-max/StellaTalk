<script setup lang="ts">
import {
  computed,
  inject,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch,
} from "vue";
import { Capacitor } from "@capacitor/core";
import { useRoute, useRouter } from "vue-router";
import { Bell, Save } from "lucide-vue-next";
import { useWorkspaceStore } from "../../stores/workspace";
import { localDateTimeToUtc, nextOccurrence } from "../../core/scheduler";
import {
  getSystemNotificationPermission,
  openTaskNotificationSettings,
  requestSystemNotificationPermission,
  showTaskTestNotification,
  type SystemNotificationPermission,
} from "../../core/platform/notifications";
import { uid, type Schedule } from "../../data/models";
import { ensureTaskBackgroundPermission } from "../../core/platform/task-background-permission";
import { saveScheduledTask } from "../../core/scheduler/persistence";
import { navigateBack } from "../../core/platform/navigation";

const store = useWorkspaceStore();
const router = useRouter();
const route = useRoute();
const preview = inject("stellatalk:swipe-preview", false);
const editing = computed(() => route.params.id !== "new");
const saving = ref(false);
const loaded = ref(false);
const missing = ref(false);
const error = ref("");
const onceDateTime = ref("");
const permission = ref<SystemNotificationPermission>("default");
const requestingPermission = ref(false);
const testingNotification = ref(false);
const openingNotificationSettings = ref(false);
const notificationMessage = ref("");
const androidNotifications =
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
let permissionRevision = 0;
let active = true;
onBeforeUnmount(() => {
  active = false;
  permissionRevision++;
});
const form = reactive<Schedule>({
  id: uid(),
  name: "",
  enabled: true,
  scheduleType: "daily",
  localTime: "08:00",
  weekdays: [1, 2, 3, 4, 5],
  nextRunAt: 0,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai",
  targetType: "persona",
  targetId: "",
  prompt: "",
  notificationEnabled: true,
  missedPolicy: "skip",
  createdAt: Date.now(),
  updatedAt: Date.now(),
});
const weekdays = [
  { day: 1, name: "一" },
  { day: 2, name: "二" },
  { day: 3, name: "三" },
  { day: 4, name: "四" },
  { day: 5, name: "五" },
  { day: 6, name: "六" },
  { day: 0, name: "日" },
];
const targetOptions = computed(() =>
  form.targetType === "persona"
    ? store.personas.map((persona) => ({ id: persona.id, name: persona.name }))
    : store.spaces.map((space) => ({ id: space.id, name: space.name })),
);
const validTimezone = computed(() => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: form.timezone }).format();
    return true;
  } catch {
    return false;
  }
});
const nextTime = computed(() => {
  if (
    !validTimezone.value ||
    (form.scheduleType === "weekly" && !form.weekdays.length)
  )
    return 0;
  try {
    return form.scheduleType === "once"
      ? onceDateTime.value
        ? localDateTimeToUtc(onceDateTime.value, form.timezone)
        : 0
      : nextOccurrence(form, Date.now());
  } catch {
    return 0;
  }
});
const formattedNextTime = computed(() => {
  if (!nextTime.value || !validTimezone.value) return "未设置执行时间";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      timeZone: form.timezone,
      month: "long",
      day: "numeric",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(nextTime.value);
  } catch {
    return "时间格式有误";
  }
});
const targetName = computed(
  () =>
    targetOptions.value.find((target) => target.id === form.targetId)?.name ||
    "还未选择",
);
watch(
  () => form.targetType,
  () => {
    if (loaded.value) form.targetId = "";
  },
  { flush: "sync" },
);

function asLocalDateTime(timestamp: number, timezone: string) {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(timestamp);
  const value = (name: string) =>
    parts.find((part) => part.type === name)?.value || "";
  return `${value("year")}-${value("month")}-${value("day")}T${value("hour")}:${value("minute")}`;
}
onMounted(async () => {
  if (preview) {
    loaded.value = true;
    return;
  }
  const revision = ++permissionRevision;
  void getSystemNotificationPermission()
    .then((value) => {
      if (active && revision === permissionRevision) permission.value = value;
    })
    .catch(() => {
      if (active && revision === permissionRevision)
        permission.value = "unsupported";
    });
  try {
    if (!store.ready) await store.init();
    if (editing.value) {
      const schedule = store.schedules.find(
        (item) => item.id === String(route.params.id),
      );
      if (!schedule) {
        missing.value = true;
        return;
      }
      Object.assign(form, schedule, { weekdays: [...schedule.weekdays] });
      if (form.scheduleType === "once")
        onceDateTime.value = asLocalDateTime(
          schedule.nextRunAt,
          schedule.timezone,
        );
    } else
      onceDateTime.value = asLocalDateTime(Date.now() + 3600000, form.timezone);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "任务加载失败。";
  } finally {
    loaded.value = true;
  }
});
function toggleDay(day: number) {
  form.weekdays = form.weekdays.includes(day)
    ? form.weekdays.filter((value) => value !== day)
    : [...form.weekdays, day].sort();
}
async function enableNotifications(allowRequest = true) {
  if (!active || preview || requestingPermission.value) return false;
  requestingPermission.value = true;
  permissionRevision++;
  notificationMessage.value = "";
  try {
    let current = await getSystemNotificationPermission();
    if (!active) return false;
    if (current !== "granted" && allowRequest)
      current = await requestSystemNotificationPermission();
    if (!active) return false;
    permission.value = current;
    if (current === "granted") return true;
    notificationMessage.value =
      current === "unsupported"
        ? "当前环境无法使用系统通知，任务未创建或启用。请使用支持系统通知的环境后重试。"
        : "未获通知权限，任务未创建或启用。请允许系统通知；已拒绝时可前往系统通知设置开启。";
  } catch {
    if (active)
      notificationMessage.value =
        "无法确认通知权限，任务未创建或启用。请检查系统通知设置后重试。";
  } finally {
    if (active) requestingPermission.value = false;
  }
  return false;
}
async function testNotification() {
  if (
    !active ||
    preview ||
    saving.value ||
    requestingPermission.value ||
    testingNotification.value ||
    openingNotificationSettings.value
  )
    return;
  testingNotification.value = true;
  notificationMessage.value = "";
  try {
    if (!(await enableNotifications()) || !active) return;
    const persona =
      form.targetType === "persona"
        ? store.personas.find((item) => item.id === form.targetId)
        : store.personas.find((item) =>
            store.members.some(
              (member) =>
                member.spaceId === form.targetId &&
                member.personaId === item.id,
            ),
          );
    const sent = await showTaskTestNotification({
      senderName: persona?.name,
      avatar: persona?.avatar,
      content: "这是一条消息通知测试，任务结果也会像这样提醒你。",
      ...(form.targetType === "space"
        ? { conversationTitle: targetName.value }
        : {}),
    });
    if (active) {
      notificationMessage.value = sent
        ? "测试消息已发送，请查看系统横幅。铃声、振动和横幅由系统通知设置决定。"
        : "测试消息未能发送，请检查系统通知、横幅、铃声和振动设置。";
      store.notify(notificationMessage.value, sent ? "success" : "error");
    }
  } catch {
    if (active)
      notificationMessage.value =
        "测试消息发送失败，请检查系统通知设置后重试。";
  } finally {
    if (active) testingNotification.value = false;
  }
}
async function openNotificationSettings() {
  if (
    !active ||
    preview ||
    saving.value ||
    requestingPermission.value ||
    testingNotification.value ||
    openingNotificationSettings.value
  )
    return;
  openingNotificationSettings.value = true;
  try {
    const opened = await openTaskNotificationSettings();
    if (active)
      notificationMessage.value = opened
        ? "请开启消息通知频道中的横幅、铃声和振动；返回后点击允许通知或保存任务重新检查。"
        : "无法打开系统设置，请在手机设置 → 应用 → 樱绊 → 通知中开启消息通知。";
  } catch {
    if (active)
      notificationMessage.value =
        "无法打开系统设置，请在手机的应用通知设置中开启樱绊消息通知。";
  } finally {
    if (active) openingNotificationSettings.value = false;
  }
}
async function save() {
  if (
    !active ||
    preview ||
    saving.value ||
    requestingPermission.value ||
    testingNotification.value ||
    openingNotificationSettings.value
  )
    return;
  error.value = "";
  if (!validTimezone.value) {
    error.value = "请输入有效的 IANA 时区，例如 Asia/Shanghai。";
    return;
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(form.localTime)) {
    error.value = "请选择有效的执行时间。";
    return;
  }
  if (form.scheduleType === "weekly" && !form.weekdays.length) {
    error.value = "每周任务需要至少选择一天。";
    return;
  }
  if (!targetOptions.value.some((target) => target.id === form.targetId)) {
    error.value = "请选择一个有效的执行角色或群聊。";
    return;
  }
  if (!form.prompt.trim()) {
    error.value = "请写下任务执行时要发送的提示词。";
    return;
  }
  if (!nextTime.value || !Number.isFinite(nextTime.value)) {
    error.value = "无法计算执行时间，请检查设置。";
    return;
  }
  if (form.scheduleType === "once" && nextTime.value <= Date.now()) {
    error.value = "一次性任务的执行时间需要晚于现在。";
    return;
  }
  saving.value = true;
  try {
    const schedule = {
      ...form,
      name:
        form.name.trim() ||
        `${targetName.value.slice(0, 53)} · ${form.prompt.trim().slice(0, 24)}`,
      prompt: form.prompt.trim(),
      weekdays: [...form.weekdays],
      nextRunAt: nextTime.value,
      updatedAt: Date.now(),
    };
    if (schedule.enabled) {
      if (!(await ensureTaskBackgroundPermission(() => active && !preview)))
        return;
    }
    if (
      (!editing.value || schedule.enabled) &&
      (!androidNotifications || schedule.enabled)
    ) {
      // Native task activation already owns this attempt's permission prompt.
      if (!(await enableNotifications(!androidNotifications))) {
        if (active) error.value = notificationMessage.value;
        return;
      }
      schedule.notificationEnabled = true;
    }
    if (!active) return;
    await saveScheduledTask(schedule);
    await store.refresh();
    store.notify(editing.value ? "任务已更新" : "任务已创建", "success");
    await router.push("/tasks");
  } catch (cause) {
    await store.refresh().catch(() => undefined);
    if (active)
      error.value =
        cause instanceof Error ? cause.message : "任务保存失败，请重试。";
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="page task-edit-page">
    <header class="page-heading">
      <h1>{{ editing ? "编辑任务" : "新建任务" }}</h1>
    </header>
    <div v-if="!loaded" class="empty-state card">正在打开任务…</div>
    <div v-else-if="missing" class="empty-state card">
      <h2>任务不存在</h2>
      <RouterLink
        class="btn secondary"
        to="/tasks"
        @click.prevent="navigateBack(router)"
        >返回任务</RouterLink
      >
    </div>
    <form v-else class="task-editor card" @submit.prevent="save">
      <div class="editor-main">
        <section class="form-section">
          <div class="form-title"><h2>发给谁</h2></div>
          <div class="target-grid">
            <div class="field">
              <label for="target-type" class="sr-only">对话方式</label
              ><select id="target-type" v-model="form.targetType">
                <option value="persona">私聊</option>
                <option value="space">群聊</option>
              </select>
            </div>
            <div class="field">
              <label for="target" class="sr-only">{{
                form.targetType === "persona" ? "聊天伙伴" : "群聊"
              }}</label
              ><select id="target" v-model="form.targetId" required>
                <option value="" disabled>
                  {{ form.targetType === "persona" ? "选择伙伴" : "选择群聊" }}
                </option>
                <option
                  v-for="target in targetOptions"
                  :key="target.id"
                  :value="target.id"
                >
                  {{ target.name }}
                </option>
              </select>
            </div>
          </div>
          <p v-if="!targetOptions.length" class="help-text">
            还没有{{
              form.targetType === "persona" ? "伙伴" : "群聊"
            }}。<RouterLink
              :to="
                form.targetType === 'persona'
                  ? '/settings/personas'
                  : '/spaces/new/edit'
              "
              >去添加</RouterLink
            >
          </p>
        </section>
        <section class="form-section">
          <div class="form-title"><h2>什么时候</h2></div>
          <fieldset class="cadence-field">
            <legend class="sr-only">执行频率</legend>
            <div class="cadence-options">
              <label :class="{ selected: form.scheduleType === 'once' }"
                ><input
                  v-model="form.scheduleType"
                  type="radio"
                  value="once"
                /><span>仅此一次</span></label
              >
              <label :class="{ selected: form.scheduleType === 'daily' }"
                ><input
                  v-model="form.scheduleType"
                  type="radio"
                  value="daily"
                /><span>每天</span></label
              >
              <label :class="{ selected: form.scheduleType === 'weekly' }"
                ><input
                  v-model="form.scheduleType"
                  type="radio"
                  value="weekly"
                /><span>每周</span></label
              >
            </div>
          </fieldset>
          <div v-if="form.scheduleType === 'weekly'" class="weekday-field">
            <label>选择星期</label>
            <div class="weekday-buttons">
              <button
                v-for="day in weekdays"
                :key="day.day"
                type="button"
                :class="{ selected: form.weekdays.includes(day.day) }"
                :aria-pressed="form.weekdays.includes(day.day)"
                :aria-label="'星期' + day.name"
                @click="toggleDay(day.day)"
              >
                {{ day.name }}
              </button>
            </div>
          </div>
          <div v-if="form.scheduleType === 'once'" class="field time-field">
            <label for="once-time" class="sr-only">执行日期与时间</label
            ><input
              id="once-time"
              v-model="onceDateTime"
              type="datetime-local"
              required
            />
          </div>
          <div v-else class="field time-field">
            <label for="local-time" class="sr-only">执行时间</label
            ><input
              id="local-time"
              v-model="form.localTime"
              type="time"
              required
            />
          </div>
          <p class="next-time">
            {{ form.enabled ? "下次：" : "暂停中 · " }}{{ formattedNextTime }}
          </p>
        </section>
        <section class="form-section">
          <div class="field">
            <label for="task-prompt" class="section-label">做什么</label
            ><textarea
              id="task-prompt"
              v-model="form.prompt"
              aria-label="任务提示词"
              rows="3"
              maxlength="20000"
              placeholder="例如：每天给我一句鼓励"
              required
            ></textarea>
          </div>
        </section>
        <label class="toggle-row enable-task"
          ><strong>启用任务</strong
          ><input
            v-model="form.enabled"
            type="checkbox"
            :disabled="preview || saving || requestingPermission"
        /></label>
        <section class="editor-details" aria-labelledby="task-settings-title">
          <h2 id="task-settings-title">更多设置</h2>
          <div class="field">
            <label for="task-name">任务名称</label
            ><input
              id="task-name"
              v-model="form.name"
              maxlength="80"
              placeholder="留空自动命名"
            />
          </div>
          <div class="field">
            <label for="timezone">时区</label
            ><input
              id="timezone"
              v-model.trim="form.timezone"
              list="timezones"
              placeholder="Asia/Shanghai"
              required
              :aria-invalid="!validTimezone"
            /><datalist id="timezones">
              <option value="Asia/Shanghai" />
              <option value="Asia/Hong_Kong" />
              <option value="Asia/Tokyo" />
              <option value="Europe/London" />
              <option value="Europe/Paris" />
              <option value="America/New_York" />
              <option value="America/Los_Angeles" />
              <option value="UTC" />
            </datalist>
            <p v-if="!validTimezone" class="error-text">请选择有效时区</p>
          </div>
          <div class="field">
            <label for="missed-policy">错过时间后</label
            ><select id="missed-policy" v-model="form.missedPolicy">
              <option value="skip">等待下一次</option>
              <option value="latest">补发最近一次</option>
            </select>
          </div>
          <div class="notification-permission">
            <Bell :size="15" />
            <div class="notification-details">
              <strong>系统通知</strong>
              <p v-if="permission === 'granted'">已允许通知</p>
              <p v-else-if="permission === 'denied'">
                系统通知已关闭，请在设置中开启。
              </p>
              <p v-else-if="permission === 'unsupported'">
                当前环境不支持系统通知。
              </p>
              <p v-else>保存时允许通知即可。</p>
              <div class="notification-actions">
                <button
                  v-if="
                    permission !== 'granted' && permission !== 'unsupported'
                  "
                  type="button"
                  :disabled="
                    preview ||
                    saving ||
                    requestingPermission ||
                    testingNotification ||
                    openingNotificationSettings
                  "
                  @click="enableNotifications()"
                >
                  {{ requestingPermission ? "正在申请…" : "允许通知" }}
                </button>
                <button
                  v-if="permission === 'granted'"
                  type="button"
                  :disabled="
                    preview ||
                    saving ||
                    requestingPermission ||
                    testingNotification ||
                    openingNotificationSettings
                  "
                  @click="testNotification"
                >
                  {{ testingNotification ? "正在发送…" : "发送测试消息" }}
                </button>
                <button
                  v-if="androidNotifications"
                  type="button"
                  :disabled="
                    preview ||
                    saving ||
                    requestingPermission ||
                    testingNotification ||
                    openingNotificationSettings
                  "
                  @click="openNotificationSettings"
                >
                  {{
                    openingNotificationSettings ? "正在打开…" : "系统通知设置"
                  }}
                </button>
              </div>
              <p v-if="notificationMessage" role="status">
                {{ notificationMessage }}
              </p>
            </div>
          </div>
          <p class="help-text execution-note">
            {{
              androidNotifications
                ? "手机会按时执行，后台限制可能延迟。"
                : "网页版需保持页面打开。"
            }}
            执行失败可在记录中重试。
          </p>
        </section>
      </div>
      <div class="editor-footer">
        <p v-if="error" class="error-text" role="alert">{{ error }}</p>
        <div class="page-actions">
          <button
            class="btn primary"
            type="submit"
            :disabled="
              preview ||
              saving ||
              requestingPermission ||
              testingNotification ||
              openingNotificationSettings
            "
          >
            <Save :size="15" />{{
              requestingPermission
                ? "正在确认…"
                : saving
                  ? "正在保存…"
                  : "保存任务"
            }}
          </button>
        </div>
      </div>
    </form>
  </div>
</template>
<style scoped>
.task-edit-page {
  max-width: 640px;
}
.page-heading {
  margin-bottom: 20px;
}
.page-heading h1 {
  font-size: 21px;
}
.task-editor {
  padding: 22px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.editor-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 22px;
}
.form-section {
  min-width: 0;
  padding: 0;
  margin: 0;
}
.form-title {
  margin-bottom: 10px;
}
.form-section h2,
.section-label {
  font-size: 13px;
  font-weight: 600;
  margin: 0;
}
.field {
  margin: 0;
  min-width: 0;
}
.field > label {
  font-size: 13px;
}
.field input,
.field select {
  min-height: 44px;
}
.field textarea {
  resize: vertical;
  min-height: 96px;
}
.target-grid {
  display: grid;
  grid-template-columns: 82px minmax(0, 1fr);
  gap: 8px;
}
.cadence-field {
  border: 0;
  margin: 0;
  padding: 0;
  min-width: 0;
}
.cadence-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.cadence-options label {
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  min-height: 44px;
  border: 1px solid var(--line);
  border-radius: 9px;
  color: var(--muted);
  cursor: pointer;
  font-size: 13px;
}
.cadence-options label.selected {
  border-color: var(--accent);
  background: var(--soft);
  color: var(--ink);
  font-weight: 600;
}
.cadence-options input {
  position: absolute;
  opacity: 0;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  cursor: pointer;
}
.cadence-options label:has(input:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.time-field {
  margin-top: 12px;
}
.next-time {
  font-size: 12px;
  color: var(--muted);
  margin: 8px 0 0;
  line-height: 1.6;
}
.weekday-field {
  margin-top: 14px;
}
.weekday-field > label {
  font-size: 12px;
  color: var(--muted);
  display: block;
  margin-bottom: 8px;
}
.weekday-buttons {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 6px;
}
.weekday-buttons button {
  min-height: 44px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 8px;
  color: var(--muted);
  background: var(--panel);
  cursor: pointer;
  font: inherit;
  font-size: 13px;
}
.weekday-buttons button.selected {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--soft);
}
.toggle-row {
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin: 0;
  padding: 0;
}
.toggle-row strong {
  font-weight: 500;
  font-size: 13px;
}
.editor-details {
  border-top: 1px solid var(--line);
  margin-top: -8px;
}
.editor-details > h2 {
  min-height: 44px;
  margin: 0;
  padding: 13px 0;
  font-size: 13px;
  font-weight: 500;
  color: var(--muted);
}
.editor-details .field {
  margin: 0 0 16px;
}
.help-text {
  color: var(--muted);
  font-size: 12px;
  line-height: 1.7;
  margin: 8px 0 0;
}
.help-text a {
  color: var(--accent);
  text-decoration: none;
}
.execution-note {
  margin-top: 16px;
}
.notification-permission {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  color: var(--muted);
  font-size: 12px;
}
.notification-permission > svg {
  flex-shrink: 0;
  margin-top: 2px;
}
.notification-details {
  min-width: 0;
}
.notification-details > strong {
  color: var(--ink);
  font-weight: 500;
}
.notification-details p {
  margin: 6px 0 0;
  overflow-wrap: anywhere;
  line-height: 1.7;
}
.notification-actions {
  display: flex;
  gap: 8px 14px;
  flex-wrap: wrap;
  margin-top: 6px;
}
.notification-actions button {
  min-height: 44px;
  color: var(--accent);
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  cursor: pointer;
}
.notification-actions button:disabled {
  opacity: 0.55;
  cursor: wait;
}
.editor-footer {
  position: sticky;
  bottom: 0;
  z-index: 1;
  border-top: 1px solid var(--line);
  padding-top: 16px;
  padding-bottom: 4px;
  background: var(--panel);
}
.error-text {
  font-size: 13px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.editor-footer > .error-text {
  margin-bottom: 12px;
}
.page-actions {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 10px;
}
.page-actions .btn {
  min-height: 44px;
}
.page-actions .primary {
  min-width: 120px;
}
@media (max-width: 420px) {
  .task-editor {
    padding: 18px 16px;
    gap: 16px;
  }
  .editor-main {
    gap: 20px;
  }
  .weekday-buttons {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .page-actions .primary {
    flex: 1;
  }
  .page-heading h1 {
    font-size: 20px;
  }
}
</style>
