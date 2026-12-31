<script setup lang="ts">
import {
  computed,
  inject,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  useId,
  watch,
} from "vue";
import { useRoute } from "vue-router";
import {
  Dice5,
  Pause,
  Play,
  RefreshCw,
  Settings2,
  Trash2,
  ChevronDown,
  Check,
} from "lucide-vue-next";
import AppDialog from "../../components/AppDialog.vue";
import UserAvatar from "../../components/UserAvatar.vue";
import { useWorkspaceStore } from "../../stores/workspace";
import { activeAccountId } from "../../data/db";
import { authState } from "../../core/auth/session";
import {
  loadProactivePolicies,
  saveProactivePolicy,
  deleteProactivePolicy,
  rollProactivePolicy,
  proactiveState,
} from "../../core/proactive";
import {
  proactiveOutcomes,
  type ProactiveConfig,
  type ProactivePolicy,
} from "../../core/proactive/types";
import {
  getTaskNotificationStatus,
  openTaskNotificationSettings,
  requestSystemNotificationPermission,
  type TaskNotificationStatus,
} from "../../core/platform/notifications";

const store = useWorkspaceStore();
const route = useRoute();
const preview = inject("stellatalk:swipe-preview", false);
const selectedId = ref("");
const formVersion = ref(0);
const formConversationId = ref("");
const picker = ref<HTMLElement>();
const pickerOpen = ref(false);
const pickerIndex = ref(0);
const pickerId = useId();
const policiesReady = ref(false);
const pending = ref("");
const error = ref("");
const result = ref("");
const resultFeedback = computed(() =>
  proactiveState.nativeError && result.value === "已开启主动来信。"
    ? "主动来信规则已保存，本机后台通知尚未就绪。"
    : result.value,
);
const deleting = ref<ProactivePolicy>();
const notificationStatus = ref<TaskNotificationStatus>();
const notificationBlocked = ref(false);
const notificationNeedsSettings = computed(
  () =>
    (notificationBlocked.value &&
      notificationStatus.value?.permission !== "unsupported") ||
    (notificationStatus.value?.permission === "granted" &&
      notificationStatus.value.headsUpEnabled === false),
);
async function refreshNotificationStatus() {
  const status = await getTaskNotificationStatus();
  if (active) {
    notificationStatus.value = status;
    if (status.permission === "granted") notificationBlocked.value = false;
  }
  return status;
}
function resumeNotificationStatus() {
  if (!document.hidden && active && !preview) void refreshNotificationStatus();
}
async function requireSystemNotifications(action: "保存" | "开启" | "授权") {
  let status = await refreshNotificationStatus();
  if (status.permission !== "granted") {
    const permission = await requestSystemNotificationPermission();
    status =
      permission === "granted"
        ? await refreshNotificationStatus()
        : { permission };
    if (active) notificationStatus.value = status;
  }
  if (status.permission === "granted") {
    if (active) notificationBlocked.value = false;
    return;
  }
  if (active) notificationBlocked.value = true;
  const reason =
    status.permission === "unsupported"
      ? "当前环境不支持系统通知"
      : "系统通知未允许";
  if (action === "授权")
    throw new Error(`${reason}，请在手机系统或浏览器站点设置中开启通知。`);
  throw new Error(
    `${reason}，${action === "保存" ? "设置未保存" : "主动来信未开启"}。请开启权限，或关闭系统通知后保存。`,
  );
}
function revealInvalidField(event: Event) {
  if (!(event.target instanceof HTMLElement)) return;
  let details = event.target.closest("details");
  while (details) {
    details.open = true;
    details = details.parentElement?.closest("details") ?? null;
  }
}
let active = true;
onBeforeUnmount(() => {
  active = false;
  window.removeEventListener("focus", resumeNotificationStatus);
  document.removeEventListener("visibilitychange", resumeNotificationStatus);
  document.removeEventListener("pointerdown", closePickerOutside);
});
const partners = computed(() => [
  ...new Map(store.personas.map((persona) => [persona.id, persona])).values(),
]);
const conversations = computed(() =>
  store.conversations.filter(
    (item) =>
      item.kind === "private" &&
      store.personas.some((persona) => persona.id === item.personaId),
  ),
);
const selected = computed(() =>
  partners.value.find((item) => item.id === selectedId.value),
);
const existing = computed(() =>
  proactiveState.policies.find((item) => item.personaId === selectedId.value),
);
function conversationFor(personaId: string, policyConversationId?: string) {
  const chats = conversations.value.filter(
    (chat) => chat.personaId === personaId,
  );
  return (
    chats.find((chat) => chat.id === policyConversationId) ??
    chats.find((chat) => chat.id === route.query.conversation) ??
    [...chats].sort((a, b) => b.lastMessageAt - a.lastMessageAt)[0]
  );
}
function selectPartner(personaId: string) {
  if (
    pending.value ||
    !policiesReady.value ||
    preview ||
    !partners.value.some((partner) => partner.id === personaId)
  )
    return;
  selectedId.value = personaId;
  pickerOpen.value = false;
}
function togglePicker() {
  if (pending.value || preview || !policiesReady.value) return;
  pickerIndex.value = Math.max(
    0,
    partners.value.findIndex((item) => item.id === selectedId.value),
  );
  pickerOpen.value = !pickerOpen.value;
}
function pickerKeydown(event: KeyboardEvent) {
  if (pending.value || preview || !policiesReady.value) return;
  if (event.key === "Tab" || event.key === "Escape") {
    pickerOpen.value = false;
    return;
  }
  if (
    !["ArrowDown", "ArrowUp", "Home", "End", "Enter", " "].includes(event.key)
  )
    return;
  event.preventDefault();
  if (event.key === "Enter" || event.key === " ") {
    if (pickerOpen.value)
      selectPartner(partners.value[pickerIndex.value]?.id ?? "");
    else togglePicker();
    return;
  }
  if (!pickerOpen.value) {
    togglePicker();
    if (event.key === "ArrowUp" || event.key === "End")
      pickerIndex.value = Math.max(0, partners.value.length - 1);
    if (event.key === "Home") pickerIndex.value = 0;
    return;
  }
  pickerIndex.value =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? partners.value.length - 1
        : (pickerIndex.value +
            (event.key === "ArrowDown" ? 1 : -1) +
            partners.value.length) %
          partners.value.length;
}
function closePickerOutside(event: PointerEvent) {
  if (event.target instanceof Node && !picker.value?.contains(event.target))
    pickerOpen.value = false;
}
function accountSnapshot() {
  return `${activeAccountId()}:${authState.user?.id ?? ""}:${authState.accessToken ?? ""}`;
}
const form = reactive<ProactiveConfig>({
  personaId: "",
  conversationTitle: "",
  enabled: true,
  intervalMinutes: 30,
  probabilityPercent: 20,
  idleMinutes: 30,
  cooldownMinutes: 120,
  dailyLimit: 3,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai",
  quietStart: "23:00",
  quietEnd: "08:00",
  notificationsEnabled: true,
});
function populate() {
  const policy = existing.value;
  formVersion.value = policy?.version ?? 0;
  formConversationId.value = policy?.conversationId ?? "";
  Object.assign(
    form,
    policy
      ? {
          personaId: policy.personaId,
          conversationTitle: policy.conversationTitle,
          enabled: policy.enabled,
          intervalMinutes: policy.intervalMinutes,
          probabilityPercent: policy.probabilityPercent,
          idleMinutes: policy.idleMinutes,
          cooldownMinutes: policy.cooldownMinutes,
          dailyLimit: policy.dailyLimit,
          timezone: policy.timezone,
          quietStart: policy.quietStart,
          quietEnd: policy.quietEnd,
          notificationsEnabled: policy.notificationsEnabled,
        }
      : {
          personaId: selected.value?.id ?? "",
          conversationTitle:
            conversationFor(selectedId.value)?.title ??
            selected.value?.name ??
            "",
          enabled: true,
          intervalMinutes: 30,
          probabilityPercent: 20,
          idleMinutes: 30,
          cooldownMinutes: 120,
          dailyLimit: 3,
          timezone:
            Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai",
          quietStart: "23:00",
          quietEnd: "08:00",
          notificationsEnabled: true,
        },
  );
}
watch(selectedId, () => {
  pickerOpen.value = false;
  populate();
});
watch(
  () => partners.value.map((partner) => partner.id).join("\0"),
  () => {
    pickerOpen.value = false;
    if (!partners.value.some((partner) => partner.id === selectedId.value))
      selectedId.value = partners.value[0]?.id ?? "";
  },
);
onMounted(async () => {
  const requested = conversations.value.find(
    (chat) => chat.id === route.query.conversation,
  )?.personaId;
  selectedId.value =
    partners.value.find((partner) => partner.id === route.query.persona)?.id ??
    partners.value.find((partner) => partner.id === requested)?.id ??
    partners.value[0]?.id ??
    "";
  if (preview) return;
  window.addEventListener("focus", resumeNotificationStatus);
  document.addEventListener("visibilitychange", resumeNotificationStatus);
  document.addEventListener("pointerdown", closePickerOutside);
  try {
    await Promise.all([loadProactivePolicies(), refreshNotificationStatus()]);
    if (active) {
      policiesReady.value = true;
      // A linked policy may use a cloud conversation not present on this device.
      const requestedPolicy = proactiveState.policies.find(
        (policy) => policy.conversationId === route.query.conversation,
      );
      if (
        !requested &&
        requestedPolicy &&
        partners.value.some(
          (partner) => partner.id === requestedPolicy.personaId,
        )
      )
        selectedId.value = requestedPolicy.personaId;
      populate();
    }
  } catch (cause) {
    if (active) error.value = message(cause);
  }
});
function message(cause: unknown) {
  return cause instanceof Error ? cause.message : "操作失败，请重试。";
}
function outcome(policy: ProactivePolicy) {
  return proactiveOutcomes[policy.lastOutcome] || "等待下一次掷骰";
}
function date(value: number, timezone?: string) {
  return value
    ? new Intl.DateTimeFormat("zh-CN", {
        timeZone: timezone,
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(value)
    : "尚无记录";
}
async function perform(
  key: string,
  operation: () => Promise<unknown>,
  success: string,
) {
  if (pending.value || preview) return;
  pending.value = key;
  error.value = "";
  result.value = "";
  try {
    await operation();
    if (active && success) result.value = success;
  } catch (cause) {
    if (active) error.value = message(cause);
  } finally {
    if (active) pending.value = "";
  }
}
async function save() {
  if (!selected.value || !policiesReady.value) return;
  const personaId = selected.value.id;
  const config = { ...form, personaId };
  const version = formVersion.value;
  const policyConversationId =
    formConversationId.value || existing.value?.conversationId;
  const account = accountSnapshot();
  const assertCurrent = () => {
    if (!active || accountSnapshot() !== account)
      throw new Error("账号已切换，请重新操作。");
    if (!partners.value.some((partner) => partner.id === personaId))
      throw new Error("这位伙伴已不存在，请重新选择。");
  };
  await perform(
    "save",
    async () => {
      if (config.enabled && config.notificationsEnabled)
        await requireSystemNotifications("保存");
      assertCurrent();
      let chat = conversationFor(personaId, policyConversationId);
      // Only an explicit save creates a missing chat, after notification consent.
      if (!chat && (config.enabled || !policyConversationId)) {
        chat = await store.createChat(personaId);
        assertCurrent();
      }
      await saveProactivePolicy(
        policyConversationId ?? chat!.id,
        {
          ...config,
          conversationTitle: chat?.title ?? config.conversationTitle,
        },
        version,
      );
      if (active && selectedId.value === personaId) populate();
    },
    config.enabled ? "已开启主动来信。" : "已保存，当前暂停。",
  );
}
async function toggle(policy: ProactivePolicy) {
  await perform(
    policy.conversationId,
    async () => {
      if (!policy.enabled && policy.notificationsEnabled)
        await requireSystemNotifications("开启");
      if (!active) return;
      const next = await saveProactivePolicy(
        policy.conversationId,
        { ...policy, enabled: !policy.enabled },
        policy.version,
      );
      if (active && selectedId.value === policy.personaId) {
        // The server's conversation ID may belong to another device. Preserve
        // unsaved editor fields while adopting this explicit toggle's version.
        formVersion.value = next.version;
        formConversationId.value = next.conversationId;
        form.enabled = next.enabled;
      }
    },
    policy.enabled ? "已暂停主动来信。" : "已开启主动来信。",
  );
}
async function refreshPolicies() {
  await perform(
    "refresh",
    async () => {
      await loadProactivePolicies();
      if (active) {
        policiesReady.value = true;
        populate();
      }
    },
    "已刷新规则。",
  );
}
async function roll(policy: ProactivePolicy) {
  await perform(
    policy.conversationId,
    async () => {
      const next = await rollProactivePolicy(policy.conversationId);
      if (active)
        result.value = `${next.lastRoll ? `骰点 ${next.lastRoll} / 100 · ` : ""}${outcome(next)}`;
    },
    "",
  );
}
async function remove() {
  if (!deleting.value) return;
  const policy = deleting.value;
  await perform(
    "delete",
    () => deleteProactivePolicy(policy.conversationId),
    "主动来信规则已删除，已有聊天消息保留。",
  );
  if (active && !error.value) {
    deleting.value = undefined;
    populate();
  }
}
async function allowNotifications() {
  await perform(
    "permission",
    () => requireSystemNotifications("授权"),
    "系统通知已允许。",
  );
}
async function openNotificationSettings() {
  await perform(
    "notification-settings",
    async () => {
      if (!(await openTaskNotificationSettings()))
        throw new Error("请在手机系统或浏览器站点设置中开启通知。");
    },
    "已打开系统通知设置，允许通知和悬浮提醒后返回。",
  );
}
function edit(policy: ProactivePolicy) {
  if (!partners.value.some((partner) => partner.id === policy.personaId)) {
    error.value = "这位伙伴已不存在，请先创建伙伴。";
    return;
  }
  selectedId.value = policy.personaId;
  populate();
  document
    .getElementById("proactive-editor")
    ?.scrollIntoView({ behavior: "smooth", block: "start" });
}
</script>

<template>
  <div class="page proactive-page">
    <header class="page-heading">
      <div>
        <h1><Dice5 :size="22" />主动来信</h1>
        <p class="page-subtitle">为日常留一点意外的问候</p>
      </div>
      <RouterLink class="text-link" to="/tasks">定时任务</RouterLink>
    </header>
    <p v-if="error" class="feedback error" role="alert">
      {{ error
      }}<button
        v-if="!pending && !notificationBlocked"
        class="btn small"
        @click="refreshPolicies"
      >
        重新读取
      </button>
    </p>
    <p
      v-if="!preview && proactiveState.nativeError"
      class="feedback error"
      role="alert"
      aria-label="后台通知状态"
    >
      {{ proactiveState.nativeError }}
    </p>
    <p v-if="resultFeedback" class="feedback" role="status">
      {{ resultFeedback }}
    </p>
    <form
      id="proactive-editor"
      class="card policy-editor"
      @submit.prevent="save"
      @invalid.capture="revealInvalidField"
    >
      <p v-if="!partners.length" class="empty-copy">
        <span class="empty-symbol"
          ><Dice5 :size="30" :stroke-width="1.4"
        /></span>
        先创建一位聊天伙伴。<RouterLink to="/settings/personas"
          >创建伙伴</RouterLink
        >
      </p>
      <template v-else>
        <div class="editor-heading">
          <div>
            <h2>来信偏好</h2>
            <p>选择伙伴，设定问候的节奏</p>
          </div>
          <span class="editor-status" :class="{ enabled: existing?.enabled }">{{
            existing ? (existing.enabled ? "已开启" : "已暂停") : "尚未保存"
          }}</span>
        </div>
        <div ref="picker" class="field partner-picker">
          <span id="proactive-partner-label">聊天伙伴</span>
          <button
            class="partner-trigger"
            type="button"
            role="combobox"
            aria-label="主动来信伙伴"
            aria-haspopup="listbox"
            :aria-expanded="pickerOpen"
            :aria-controls="pickerId"
            :aria-activedescendant="
              pickerOpen ? `${pickerId}-option-${pickerIndex}` : undefined
            "
            :disabled="!!pending || preview || !policiesReady"
            @click="togglePicker"
            @keydown="pickerKeydown"
          >
            <UserAvatar
              v-if="selected"
              class="partner-avatar"
              :avatar="selected.avatar"
              :name="selected.name"
              :size="32"
            />
            <span class="partner-name">{{ selected?.name || "选择伙伴" }}</span>
            <ChevronDown :size="16" aria-hidden="true" />
          </button>
          <ul
            v-if="pickerOpen"
            :id="pickerId"
            class="partner-options"
            role="listbox"
            aria-label="聊天伙伴"
          >
            <li
              v-for="(partner, index) in partners"
              :id="`${pickerId}-option-${index}`"
              :key="partner.id"
              role="option"
              :aria-label="partner.name"
              :aria-selected="partner.id === selectedId"
              :class="{ highlighted: pickerIndex === index }"
              @mousedown.prevent
              @click="selectPartner(partner.id)"
            >
              <UserAvatar
                class="partner-avatar"
                :avatar="partner.avatar"
                :name="partner.name"
                :size="32"
              />
              <span class="partner-name">{{ partner.name }}</span>
              <Check
                v-if="partner.id === selectedId"
                :size="16"
                aria-hidden="true"
              />
            </li>
          </ul>
        </div>
        <fieldset :disabled="!!pending || preview">
          <legend class="sr-only">主动来信参数</legend>
          <details class="advanced-settings">
            <summary><span>更多设置</span><ChevronDown :size="16" /></summary>
            <div class="setting-rows">
              <label class="toggle-row"
                ><strong>开启主动来信</strong
                ><input
                  v-model="form.enabled"
                  type="checkbox"
                  aria-label="开启主动来信" /></label
              ><label class="toggle-row"
                ><strong>系统通知</strong
                ><input
                  v-model="form.notificationsEnabled"
                  type="checkbox"
                  aria-label="主动来信消息提醒"
              /></label>
            </div>
            <div
              v-if="
                form.notificationsEnabled &&
                (notificationNeedsSettings ||
                  notificationStatus?.permission !== 'granted')
              "
              class="notification-controls"
            >
              <p
                v-if="
                  notificationStatus?.permission === 'granted' &&
                  notificationStatus.headsUpEnabled === false
                "
                class="help"
                role="status"
              >
                悬浮提醒未开启
              </p>
              <button
                v-if="notificationStatus?.permission !== 'granted'"
                class="btn small secondary"
                type="button"
                @click="allowNotifications"
              >
                允许系统通知</button
              ><button
                v-if="notificationNeedsSettings"
                class="btn small secondary"
                type="button"
                @click="openNotificationSettings"
              >
                系统通知设置
              </button>
            </div>
            <div class="form-grid">
              <label class="field"
                >尝试间隔（分钟）<input
                  v-model.number="form.intervalMinutes"
                  aria-label="检查间隔（分钟）"
                  type="number"
                  min="15"
                  max="1440"
                  step="1"
                  required
              /></label>
              <label class="field"
                >来信概率（%）<input
                  v-model.number="form.probabilityPercent"
                  type="number"
                  min="1"
                  max="100"
                  step="1"
                  required
              /></label>
              <label class="field"
                >每天最多几条<input
                  v-model.number="form.dailyLimit"
                  type="number"
                  min="1"
                  max="10"
                  step="1"
                  required
              /></label>
              <label class="field"
                >至少空闲（分钟）<input
                  v-model.number="form.idleMinutes"
                  type="number"
                  min="5"
                  max="1440"
                  step="1"
                  required
              /></label>
              <label class="field"
                >来信最短间隔（分钟）<input
                  v-model.number="form.cooldownMinutes"
                  type="number"
                  min="15"
                  max="10080"
                  step="1"
                  required
              /></label>
              <label class="field"
                >时区<input
                  v-model.trim="form.timezone"
                  required
                  placeholder="Asia/Shanghai"
              /></label>
              <label class="field"
                >免打扰开始<input
                  v-model="form.quietStart"
                  type="time"
                  required /></label
              ><label class="field"
                >免打扰结束<input v-model="form.quietEnd" type="time" required
              /></label>
            </div>
            <p class="help">
              免打扰起止相同则关闭。未命中时，下次概率增加 10 个百分点，最高
              100%；来信后恢复。
            </p>
          </details>
          <div class="editor-footer">
            <p class="consent">
              保存即同意同步少量聊天文字以生成来信，可能产生 AI 费用。
            </p>
            <div class="save-row">
              <button
                class="btn primary"
                type="submit"
                aria-label="保存主动来信设置"
                :disabled="!selected || !policiesReady"
              >
                <RefreshCw
                  v-if="pending === 'save'"
                  :size="16"
                  class="spinning"
                />{{ pending === "save" ? "正在保存…" : "保存" }}
              </button>
            </div>
          </div>
        </fieldset>
      </template>
    </form>
    <section
      v-if="proactiveState.policies.length"
      class="policy-list"
      aria-label="主动来信规则"
    >
      <h2>已设置的伙伴</h2>
      <article
        v-for="policy in proactiveState.policies"
        :key="policy.conversationId"
        class="policy-card"
      >
        <header>
          <UserAvatar
            :avatar="
              store.personas.find((p) => p.id === policy.personaId)?.avatar
            "
            :name="policy.conversationTitle"
            :size="36"
          />
          <div class="policy-identity">
            <strong>{{
              store.personas.find((p) => p.id === policy.personaId)?.name ||
              policy.conversationTitle
            }}</strong
            ><span class="policy-status" :class="{ enabled: policy.enabled }">{{
              policy.enabled
                ? "今日 " + (policy.sentToday || 0) + " 条"
                : "已暂停"
            }}</span>
          </div>
          <button
            class="btn icon"
            :disabled="!!pending"
            :aria-label="'设置 ' + policy.conversationTitle + ' 的主动来信'"
            @click="edit(policy)"
          >
            <Settings2 :size="17" />
          </button>
        </header>
        <p v-if="policy.errorMessage" class="error" role="status">
          {{ policy.errorMessage }}
        </p>
        <div class="policy-actions">
          <button
            class="btn small secondary"
            :disabled="!!pending || preview"
            @click="roll(policy)"
          >
            <Dice5 :size="15" />立即掷骰</button
          ><button
            class="btn small secondary"
            :disabled="!!pending || preview"
            @click="toggle(policy)"
          >
            <Pause v-if="policy.enabled" :size="14" /><Play
              v-else
              :size="14"
            />{{ policy.enabled ? "暂停" : "开启" }}
          </button>
          <details class="policy-record">
            <summary>记录<ChevronDown :size="14" /></summary>
            <dl>
              <div>
                <dt>最近一次</dt>
                <dd>{{ outcome(policy) }}</dd>
              </div>
              <div v-if="policy.lastRoll">
                <dt>骰点</dt>
                <dd>{{ policy.lastRoll }} / 100</dd>
              </div>
              <div>
                <dt>下次概率</dt>
                <dd>
                  {{
                    policy.currentProbabilityPercent ??
                    policy.probabilityPercent
                  }}%
                </dd>
              </div>
              <div>
                <dt>下次尝试</dt>
                <dd>
                  {{
                    policy.enabled
                      ? date(policy.nextCheckAt, policy.timezone)
                      : "暂停中"
                  }}
                </dd>
              </div>
            </dl>
            <button
              class="btn small danger"
              :disabled="!!pending || preview"
              :aria-label="
                '删除 ' + policy.conversationTitle + ' 的主动来信规则'
              "
              @click="deleting = policy"
            >
              <Trash2 :size="14" />删除设置
            </button>
          </details>
        </div>
      </article>
    </section>
    <AppDialog
      v-if="deleting"
      title="删除主动来信规则"
      @close="deleting = undefined"
      ><p>删除此设置？聊天消息会保留。</p>
      <template #footer
        ><button
          class="btn secondary"
          :disabled="!!pending"
          @click="deleting = undefined"
        >
          取消</button
        ><button class="btn primary" :disabled="!!pending" @click="remove">
          删除
        </button></template
      ></AppDialog
    >
  </div>
</template>
<style scoped>
.proactive-page {
  max-width: 640px;
}
.page-heading {
  align-items: center;
  margin-bottom: 20px;
}
.page-heading h1 {
  display: flex;
  gap: 8px;
  align-items: center;
  font-size: 21px;
}
.page-subtitle {
  margin-top: 7px;
  color: var(--muted);
  font-size: calc(13px * var(--ui-font-scale, 1));
}
.editor-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 24px;
}
.editor-heading h2 {
  font-size: calc(16px * var(--ui-font-scale, 1));
}
.editor-heading p {
  margin-top: 5px;
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.editor-status {
  padding: 5px 10px;
  border-radius: 999px;
  color: var(--muted);
  background: var(--soft);
  font-size: calc(11px * var(--ui-font-scale, 1));
  white-space: nowrap;
}
.editor-status.enabled {
  color: var(--accent);
}
.text-link {
  color: var(--muted);
  font-size: 13px;
  text-decoration: none;
  padding: 10px 14px;
  min-height: 44px;
  flex-shrink: 0;
  border-radius: 999px;
  background: var(--soft);
}
.card.policy-editor {
  padding: 22px;
  border-radius: 24px;
}
fieldset {
  border: 0;
  padding: 0;
  margin: 0;
  min-width: 0;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
  margin: 0 0 20px;
}
.partner-picker {
  position: relative;
}
.partner-trigger,
.partner-options > li {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  min-height: 48px;
  color: var(--ink);
  font: inherit;
  text-align: left;
}
.partner-trigger {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
  cursor: pointer;
}
.partner-trigger:disabled {
  opacity: 0.6;
  cursor: wait;
}
.partner-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.partner-picker .partner-avatar {
  flex: 0 0 32px;
  border-radius: 50%;
  width: 32px;
  min-width: 32px;
  max-width: 32px;
  height: 32px;
  min-height: 32px;
  max-height: 32px;
}
.partner-avatar :deep(img) {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.partner-trigger > svg {
  flex-shrink: 0;
  color: var(--muted);
}
.partner-trigger[aria-expanded="true"] > svg {
  transform: rotate(180deg);
}
.partner-trigger:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.partner-options {
  position: absolute;
  z-index: 5;
  top: calc(100% + 5px);
  left: 0;
  right: 0;
  max-height: min(300px, 45vh);
  overflow-y: auto;
  padding: 6px;
  margin: 0;
  list-style: none;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--panel);
  box-shadow: 0 8px 24px rgb(0 0 0 / 9%);
}
.partner-options > li {
  padding: 8px 10px;
  border-radius: 10px;
  cursor: pointer;
}
.partner-options > li:hover,
.partner-options > li.highlighted {
  background: var(--soft);
}
.partner-options > li > svg {
  flex-shrink: 0;
  color: var(--accent);
}
input:not([type="checkbox"]),
select {
  min-width: 0;
  width: 100%;
  min-height: 44px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
  color: var(--ink);
  font: inherit;
}
summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.setting-rows {
  margin: 4px 0 16px;
  padding: 4px 14px;
  border-radius: 16px;
  background: var(--soft);
}
.toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 52px;
  padding: 8px 0;
  font-size: 13px;
}
.toggle-row + .toggle-row {
  border-top: 0;
}
.toggle-row strong {
  font-weight: 500;
}
.toggle-row input {
  flex-shrink: 0;
}
summary {
  cursor: pointer;
  color: var(--muted);
  font-size: 13px;
  min-height: 44px;
  padding: 13px 0;
}
.advanced-settings {
  padding: 0 14px;
  border: 1px solid var(--line);
  border-radius: 16px;
}
.advanced-settings > summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  list-style: none;
}
.advanced-settings > summary::-webkit-details-marker {
  display: none;
}
.advanced-settings[open] > summary > svg {
  transform: rotate(180deg);
}
.advanced-settings[open] {
  padding-bottom: 14px;
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}
.form-grid .field {
  margin: 0;
}
.help,
.consent {
  color: var(--muted);
  font-size: 12px;
  line-height: 1.7;
  margin-top: 12px;
}
.consent {
  margin: 0;
  flex: 1;
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.editor-footer {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-top: 24px;
  padding-top: 18px;
  border-top: 1px solid var(--line);
}
.save-row {
  display: flex;
  justify-content: flex-end;
}
.save-row .btn {
  min-width: 112px;
  min-height: 44px;
  border-radius: 999px;
}
.feedback {
  padding: 12px 14px;
  background: var(--soft);
  border-radius: 9px;
  font-size: 13px;
  margin-bottom: 16px;
  line-height: 1.6;
}
.feedback .btn {
  margin-top: 6px;
}
.error {
  color: var(--danger);
  font-size: 13px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.notification-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 0 0 12px;
}
.notification-controls .help {
  flex-basis: 100%;
  margin: 0;
}
.notification-controls .btn {
  min-height: 44px;
}
.policy-list {
  margin-top: 28px;
}
.policy-list h2 {
  font-size: calc(14px * var(--ui-font-scale, 1));
  font-weight: 500;
  color: var(--muted);
  margin-bottom: 14px;
}
.policy-card {
  border: 1px solid var(--line);
  border-radius: 22px;
  padding: 18px;
  margin-top: 12px;
  background: var(--panel);
}
.policy-card header {
  display: flex;
  gap: 10px;
  align-items: center;
}
.policy-identity {
  flex: 1;
  display: grid;
  gap: 4px;
  min-width: 0;
}
.policy-identity strong {
  font-size: 14px;
  overflow-wrap: anywhere;
}
.policy-status {
  color: var(--muted);
  font-size: 12px;
}
.policy-status.enabled {
  color: var(--accent);
}
.policy-actions {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}
.policy-actions > .btn,
.policy-card header > .btn {
  min-height: 44px;
  border-radius: 999px;
}
.policy-card header > .btn {
  min-width: 44px;
}
.policy-record {
  flex: 1;
  min-width: 72px;
}
.policy-record > summary {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
  list-style: none;
}
.policy-record > summary::-webkit-details-marker {
  display: none;
}
.policy-record[open] {
  flex-basis: 100%;
}
dl {
  display: grid;
  gap: 10px;
  font-size: 12px;
  margin: 8px 0 16px;
}
dl > div {
  display: flex;
  gap: 12px;
  justify-content: space-between;
}
dt {
  color: var(--muted);
  flex-shrink: 0;
}
dd {
  margin: 0;
  text-align: right;
}
.empty-copy {
  font-size: 13px;
  color: var(--muted);
  line-height: 1.8;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 16px;
  padding: 16px 0;
}
.empty-symbol {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  border-radius: 22px;
  color: var(--accent);
  background: var(--soft);
}
.empty-copy a {
  color: var(--accent);
  margin-left: 8px;
  min-height: 44px;
  display: inline-flex;
  align-items: center;
}
@media (max-width: 420px) {
  .card.policy-editor {
    padding: 18px 16px;
  }
  .form-grid {
    grid-template-columns: 1fr;
    gap: 16px;
  }
  .save-row .btn {
    width: 100%;
  }
  .editor-footer {
    flex-direction: column;
    align-items: stretch;
    gap: 12px;
  }
  .page-heading h1 {
    font-size: 20px;
  }
}
</style>
