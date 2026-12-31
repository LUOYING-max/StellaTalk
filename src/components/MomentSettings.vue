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
import {
  Bell,
  ChevronDown,
  ImagePlus,
  RefreshCw,
  Settings2,
} from "lucide-vue-next";
import AppSelect from "./AppSelect.vue";
import MomentMediaArguments from "./MomentMediaArguments.vue";
import {
  loadMomentConfigs,
  publishMoment,
  saveMomentConfig,
} from "../core/moments";
import type { MomentConfig, MomentConfigInput } from "../core/moments/types";
import {
  listMcpServers,
  listMcpTools,
  type McpToolDescriptor,
} from "../core/agent/mcp";
import { resolveAgentConfiguration } from "../core/agent/configuration";
import {
  getTaskNotificationStatus,
  openTaskNotificationSettings,
  requestSystemNotificationPermission,
  type TaskNotificationStatus,
} from "../core/platform/notifications";
import { useWorkspaceStore } from "../stores/workspace";
import type { Persona } from "../data/models";

const props = defineProps<{ persona: Persona }>();
const emit = defineEmits<{ published: []; saved: [] }>();
const preview = inject("stellatalk:swipe-preview", false);
const store = useWorkspaceStore();
const open = ref(false);
const loading = ref(false);
const loaded = ref(false);
const busy = ref("");
const error = ref("");
const success = ref("");
const config = ref<MomentConfig>();
const tools = ref<McpToolDescriptor[]>([]);
const toolsLoading = ref(false);
const toolsError = ref("");
const permission = ref<TaskNotificationStatus>({ permission: "unsupported" });
const argumentsText = ref("");
const savedDraft = ref("");
const form = reactive({
  enabled: true,
  dailyLimit: "1",
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai",
  quietStart: "23:00",
  quietEnd: "08:00",
  mediaPolicy: "mixed",
  mediaTool: "",
});
let generation = 0;
let alive = true;
const controller = new AbortController();
const draftSnapshot = computed(() =>
  JSON.stringify({ form: { ...form }, argumentsText: argumentsText.value }),
);
const dirty = computed(() => draftSnapshot.value !== savedDraft.value);
const agent = computed(() => resolveAgentConfiguration(props.persona.agent));
const availableTools = computed(() =>
  tools.value.filter(
    (tool) =>
      agent.value.enabled && agent.value.tools.includes(`mcp:${tool.serverId}`),
  ),
);
const selectedTool = computed(() =>
  availableTools.value.find(
    (tool) => `${tool.serverId}:${tool.name}` === form.mediaTool,
  ),
);
const toolOptions = computed(() => [
  { value: "", label: "暂不配置配图工具" },
  ...availableTools.value.map((tool) => ({
    value: `${tool.serverId}:${tool.name}`,
    label: `${tool.serverName} · ${tool.name}`,
  })),
]);
const statusLabel = computed(() =>
  !loaded.value
    ? "读取配置"
    : config.value?.enabled === false
      ? "自动动态已暂停"
      : "每天留下一点生活片段",
);
const notificationLabel = computed(() =>
  permission.value.permission === "granted"
    ? permission.value.headsUpEnabled === false
      ? "系统通知已允许，横幅需在系统中开启"
      : "已允许系统通知"
    : permission.value.permission === "denied"
      ? "系统尚未允许通知"
      : permission.value.permission === "default"
        ? "发布后会提醒你，需要允许通知"
        : "当前环境暂不支持系统通知",
);
const nextPublishLabel = computed(() => {
  if (!config.value?.nextPublishAt) return "保存后会安排下一次发布";
  const date = new Date(config.value.nextPublishAt);
  return Number.isFinite(date.getTime())
    ? `下次发布：${date.toLocaleString("zh-CN")}`
    : "等待安排下一次发布";
});
function applyConfig(value?: MomentConfig) {
  config.value = value;
  form.enabled = value?.enabled ?? true;
  form.dailyLimit = String(value?.dailyLimit ?? 1);
  form.timezone =
    value?.timezone ||
    Intl.DateTimeFormat().resolvedOptions().timeZone ||
    "Asia/Shanghai";
  form.quietStart = value?.quietStart || "23:00";
  form.quietEnd = value?.quietEnd || "08:00";
  form.mediaPolicy = value?.mediaPolicy || "mixed";
  form.mediaTool =
    value?.mediaServerId && value.mediaToolName
      ? `${value.mediaServerId}:${value.mediaToolName}`
      : "";
  argumentsText.value = value?.mediaArguments
    ? JSON.stringify(value.mediaArguments, null, 2)
    : "";
  savedDraft.value = draftSnapshot.value;
}
async function load() {
  if (preview) return;
  const ticket = ++generation;
  loading.value = true;
  loaded.value = false;
  error.value = "";
  try {
    const configs = await loadMomentConfigs();
    if (!alive || ticket !== generation) return;
    applyConfig(configs.find((item) => item.personaId === props.persona.id));
    loaded.value = true;
  } catch (cause) {
    if (alive && ticket === generation)
      error.value =
        cause instanceof Error ? cause.message : "动态配置加载失败，请重试。";
  } finally {
    if (alive && ticket === generation) loading.value = false;
  }
}
async function loadTools() {
  if (preview || toolsLoading.value) return;
  toolsLoading.value = true;
  toolsError.value = "";
  try {
    const [servers, descriptors] = await Promise.all([
      listMcpServers(controller.signal),
      listMcpTools(controller.signal),
    ]);
    if (!alive) return;
    const enabled = new Set(
      servers.filter((server) => server.enabled).map((server) => server.id),
    );
    tools.value = descriptors.filter(
      (tool) =>
        enabled.has(tool.serverId) &&
        tool.annotations?.readOnlyHint === true &&
        tool.annotations?.destructiveHint !== true,
    );
  } catch (cause) {
    if (alive)
      toolsError.value =
        cause instanceof Error ? cause.message : "暂时无法读取配图工具。";
  } finally {
    if (alive) toolsLoading.value = false;
  }
}
async function notificationStatus() {
  if (preview) return;
  const result = await getTaskNotificationStatus();
  if (alive) permission.value = result;
}
async function authorize() {
  if (preview || busy.value) return;
  busy.value = "notification";
  try {
    if (
      permission.value.permission === "denied" ||
      permission.value.headsUpEnabled === false
    ) {
      if (!(await openTaskNotificationSettings()))
        store.notify("请在浏览器或系统设置中允许通知。", "info");
    } else await requestSystemNotificationPermission();
    await notificationStatus();
  } finally {
    if (alive) busy.value = "";
  }
}
function input(): MomentConfigInput {
  let args: Record<string, unknown> | undefined;
  if (argumentsText.value.trim()) {
    try {
      const value: unknown = JSON.parse(argumentsText.value);
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error();
      args = value as Record<string, unknown>;
    } catch {
      throw new Error("高级参数需要填写有效的 JSON 对象。");
    }
  }
  if (form.mediaTool && !selectedTool.value && form.mediaPolicy !== "text")
    throw new Error("配图工具已不可用，请重新选择已授权的只读工具。");
  if (
    !/^\d{2}:\d{2}$/.test(form.quietStart) ||
    !/^\d{2}:\d{2}$/.test(form.quietEnd)
  )
    throw new Error("请填写完整的免打扰时间。");
  return {
    version: config.value?.version ?? 0,
    enabled: form.enabled,
    dailyLimit: Number(form.dailyLimit) as 1 | 2 | 3,
    timezone: form.timezone,
    quietStart: form.quietStart,
    quietEnd: form.quietEnd,
    mediaPolicy: form.mediaPolicy as MomentConfigInput["mediaPolicy"],
    mediaServerId: selectedTool.value?.serverId ?? null,
    mediaToolName: selectedTool.value?.name ?? null,
    mediaArguments: selectedTool.value ? (args ?? {}) : null,
  };
}
async function save() {
  if (preview || busy.value || !loaded.value) return;
  busy.value = "save";
  error.value = "";
  success.value = "";
  const id = props.persona.id;
  try {
    const value = await saveMomentConfig(id, input());
    if (!alive || id !== props.persona.id) return;
    applyConfig(value);
    success.value = "动态设置已保存";
    emit("saved");
  } catch (cause) {
    if (alive && id === props.persona.id)
      error.value =
        cause instanceof Error ? cause.message : "保存失败，请重试。";
  } finally {
    if (alive && id === props.persona.id) busy.value = "";
  }
}
async function publish() {
  if (preview || busy.value || !loaded.value || dirty.value) return;
  busy.value = "publish";
  error.value = "";
  success.value = "";
  const id = props.persona.id;
  try {
    const result = await publishMoment(id);
    if (!alive || id !== props.persona.id) return;
    applyConfig(result.config);
    success.value = result.post
      ? "新的动态已发布"
      : publishOutcomeMessage(result.config);
    if (result.post) emit("published");
  } catch (cause) {
    if (alive && id === props.persona.id)
      error.value =
        cause instanceof Error ? cause.message : "发布失败，请重试。";
  } finally {
    if (alive && id === props.persona.id) busy.value = "";
  }
}
function publishOutcomeMessage(value: MomentConfig): string {
  const messages: Record<string, string> = {
    disabled: "自动动态已暂停，开启并保存设置后再发布。",
    quiet_hours: `现在是免打扰时段（${value.quietStart}–${value.quietEnd}），会在结束后安排发布。`,
    daily_limit: `今天已达到 ${value.dailyLimit} 条动态的上限，明天再继续分享。`,
    daily_attempt_limit: "今天的创作尝试已达到上限，会在明天继续。",
    busy: "这位伙伴正在创作动态，请等这次创作完成后再查看。",
    generating: "这位伙伴正在创作动态，请等这次创作完成后再查看。",
    cooldown: "刚刚已经尝试发布，请约一分钟后再试。",
    removed: "这位伙伴已不可用，请返回伙伴列表查看。",
    scheduled: "下一条动态已安排好时间，尚未发布。",
  };
  return (
    messages[value.lastOutcome] ||
    value.errorMessage ||
    (value.lastOutcome === "storage_limit"
      ? "动态存储已满，请清理历史动态后再试。"
      : value.lastOutcome === "failed"
        ? "本次动态创作失败，可以稍后重试。"
        : "本次没有新增动态，请查看当前发布状态。")
  );
}
watch(open, (value) => {
  if (value && !preview) {
    if (!tools.value.length) void loadTools();
    void notificationStatus();
  }
});
watch(
  () => props.persona.id,
  () => {
    busy.value = "";
    applyConfig();
    void load();
  },
  { immediate: true },
);
onMounted(() => {
  if (!preview) window.addEventListener("focus", notificationStatus);
});
onBeforeUnmount(() => {
  alive = false;
  generation++;
  controller.abort();
  window.removeEventListener("focus", notificationStatus);
});
</script>

<template>
  <section class="moment-settings card" aria-label="伙伴动态设置">
    <button
      class="moment-settings-toggle"
      :aria-expanded="open"
      @click="open = !open"
    >
      <span class="moment-settings-icon"><Settings2 :size="18" /></span
      ><span
        ><strong>动态设置</strong><small>{{ statusLabel }}</small></span
      ><ChevronDown :size="17" :class="{ rotated: open }" />
    </button>
    <div v-if="open" class="moment-settings-body">
      <p v-if="loading" class="moment-settings-note" role="status">
        正在读取动态设置…
      </p>
      <div v-if="!loaded && !loading && !preview" class="moment-settings-retry">
        <p>{{ error }}</p>
        <button class="btn small" @click="load">重新读取</button>
      </div>
      <form @submit.prevent="save">
        <fieldset :disabled="!!busy || !loaded || preview">
          <label class="moment-settings-switch"
            ><span
              ><strong>自动发布动态</strong
              ><small>由伙伴分享日常，只在你的账号内可见</small></span
            ><input
              v-model="form.enabled"
              type="checkbox"
              aria-label="自动发布动态"
          /></label>
          <div class="moment-settings-grid">
            <label class="moment-settings-field"
              ><span>每天最多发布</span
              ><AppSelect
                v-model="form.dailyLimit"
                label="每天最多发布"
                :options="[
                  { value: '1', label: '1 条' },
                  { value: '2', label: '2 条' },
                  { value: '3', label: '3 条' },
                ]"
                :disabled="!!busy || !loaded || preview"
            /></label>
            <label class="moment-settings-field"
              ><span>内容形式</span
              ><AppSelect
                v-model="form.mediaPolicy"
                label="动态内容形式"
                :options="[
                  { value: 'mixed', label: '文字与配图' },
                  { value: 'text', label: '仅文字' },
                  { value: 'image', label: '文字与图片' },
                  { value: 'sticker', label: '文字与表情' },
                ]"
                :disabled="!!busy || !loaded || preview"
            /></label>
            <label class="moment-settings-field"
              ><span>免打扰开始</span
              ><input
                v-model="form.quietStart"
                type="time"
                aria-label="免打扰开始时间"
                required
            /></label>
            <label class="moment-settings-field"
              ><span>免打扰结束</span
              ><input
                v-model="form.quietEnd"
                type="time"
                aria-label="免打扰结束时间"
                required
            /></label>
          </div>
          <p class="moment-settings-note">
            时区：{{ form.timezone }}。免打扰期间不自动发布。
          </p>
          <section
            v-if="form.mediaPolicy !== 'text'"
            class="moment-media-settings"
            aria-label="动态配图工具"
          >
            <div class="moment-settings-subheading">
              <ImagePlus :size="15" /><strong>配图与表情工具</strong
              ><button
                type="button"
                class="btn icon"
                aria-label="刷新配图工具"
                :disabled="toolsLoading"
                @click="loadTools"
              >
                <RefreshCw :size="13" />
              </button>
            </div>
            <AppSelect
              v-model="form.mediaTool"
              label="选择动态配图工具"
              :options="toolOptions"
              :disabled="!!busy || toolsLoading || !loaded || preview"
              @change="argumentsText = ''"
            />
            <p class="moment-settings-note">
              仅展示这位伙伴已授权、且明确标注为只读的工具。
            </p>
            <p v-if="toolsError" class="moment-settings-error" role="alert">
              {{ toolsError }}
            </p>
            <p
              v-if="!toolsLoading && !availableTools.length"
              class="moment-settings-note"
            >
              还没有可用的配图工具。可前往
              <RouterLink to="/settings/agent-tools">MCP 商店</RouterLink>
              添加服务，再在
              <RouterLink
                :to="{ path: '/settings/personas', query: { edit: persona.id, returnTo: `/personas/${encodeURIComponent(persona.id)}` } }"
                >伙伴能力</RouterLink
              >
              中授权；暂时会保留文字动态。
            </p>
            <template v-if="selectedTool"
              ><p class="moment-settings-note">
                {{ selectedTool.description }}
              </p>
              <MomentMediaArguments
                v-model="argumentsText"
                :schema="selectedTool.inputSchema"
                :disabled="!!busy || !loaded || preview"
            /></template>
          </section>
          <div class="moment-settings-footer">
            <button
              type="submit"
              class="btn primary"
              :disabled="!!busy || !loaded || preview"
            >
              {{ busy === "save" ? "正在保存…" : "保存设置" }}</button
            ><button
              type="button"
              class="btn"
              :disabled="!!busy || !loaded || preview || dirty"
              @click="publish"
            >
              {{ busy === "publish" ? "正在创作…" : "发布一条动态" }}
            </button>
          </div>
          <p v-if="dirty" class="moment-settings-note">
            先保存刚修改的设置，再发布新的动态。
          </p>
        </fieldset>
      </form>
      <div class="moment-notification">
        <Bell :size="17" /><span
          ><strong>发布后提醒我</strong
          ><small>{{ notificationLabel }}</small></span
        ><button
          v-if="
            permission.permission !== 'unsupported' &&
            (permission.permission !== 'granted' ||
              permission.headsUpEnabled === false)
          "
          class="btn small"
          :disabled="!!busy || preview"
          @click="authorize"
        >
          {{
            permission.permission === "denied" ||
            permission.headsUpEnabled === false
              ? "系统设置"
              : "允许通知"
          }}
        </button>
      </div>
      <p v-if="config?.enabled" class="moment-settings-note">
        {{ nextPublishLabel }} · 今天已发布 {{ config.publishedToday }} 条
      </p>
      <p v-if="config?.errorMessage && !error" class="moment-settings-error">
        {{ config.errorMessage }}
      </p>
      <p v-if="error && loaded" class="moment-settings-error" role="alert">
        {{ error }}
      </p>
      <p v-if="success" class="moment-settings-success" role="status">
        {{ success }}
      </p>
    </div>
  </section>
</template>

<style scoped>
.moment-settings {
  padding: 0;
  overflow: hidden;
}
.moment-settings-toggle {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 17px 20px;
  border: 0;
  background: none;
  color: var(--ink);
  text-align: left;
  cursor: pointer;
}
.moment-settings-icon {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 12px;
  background: var(--soft);
  color: var(--accent);
}
.moment-settings-toggle > span:nth-child(2) {
  flex: 1;
  display: grid;
  gap: 2px;
}
.moment-settings-toggle strong {
  font-size: 13px;
  font-weight: 600;
}
.moment-settings-toggle small,
.moment-settings-note {
  color: var(--muted);
  font-size: 11px;
  line-height: 1.7;
}
.moment-settings-toggle > svg {
  transition: transform 0.2s ease;
  color: var(--muted);
}
.moment-settings-toggle > svg.rotated {
  transform: rotate(180deg);
}
.moment-settings-body {
  padding: 0 20px 20px;
  border-top: 1px solid var(--line);
}
.moment-settings-body fieldset {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.moment-settings-switch {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 18px 0;
}
.moment-settings-switch > span,
.moment-notification > span {
  display: grid;
  gap: 3px;
  min-width: 0;
}
.moment-settings-switch strong,
.moment-notification strong {
  font-size: 12px;
  font-weight: 500;
}
.moment-settings-switch small,
.moment-notification small {
  color: var(--muted);
  font-size: 11px;
  overflow-wrap: anywhere;
}
.moment-settings-switch input {
  accent-color: var(--accent);
  width: 17px;
  height: 17px;
}
.moment-settings-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 13px;
}
.moment-settings-field {
  display: grid;
  min-width: 0;
  gap: 6px;
  font-size: 11px;
  color: var(--muted);
}
.moment-settings-field input,
.moment-settings-field textarea {
  min-width: 0;
  width: 100%;
  min-height: 40px;
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 8px 10px;
  background: var(--panel);
  color: var(--ink);
}
.moment-settings-field textarea {
  resize: vertical;
  font-family: monospace;
  font-size: 11px;
}
.moment-settings-note {
  margin: 9px 0;
}
.moment-media-settings {
  padding: 13px;
  margin-top: 15px;
  background: var(--soft);
  border-radius: 14px;
}
.moment-settings-subheading {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 8px;
}
.moment-settings-subheading strong {
  flex: 1;
  font-size: 12px;
  font-weight: 500;
}
.moment-settings-subheading .btn.icon {
  width: 28px;
  min-height: 28px;
  padding: 4px;
}
.moment-advanced summary {
  font-size: 11px;
  color: var(--muted);
  cursor: pointer;
}
.moment-advanced {
  margin-top: 11px;
}
.moment-settings-footer {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 18px 0;
}
.moment-settings-footer .btn {
  min-height: 39px;
  font-size: 12px;
}
.moment-notification {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-top: 15px;
  border-top: 1px solid var(--line);
}
.moment-notification > span {
  flex: 1;
}
.moment-notification > svg {
  flex-shrink: 0;
  color: var(--muted);
}
.moment-settings-error {
  color: var(--danger);
  font-size: 11px;
  overflow-wrap: anywhere;
}
.moment-settings-success {
  color: var(--accent);
  font-size: 12px;
}
.moment-settings-retry {
  padding-top: 15px;
  font-size: 12px;
  color: var(--danger);
}
@media (max-width: 360px) {
  .moment-settings-toggle {
    padding-inline: 15px;
  }
  .moment-settings-body {
    padding-inline: 15px;
  }
  .moment-settings-grid {
    gap: 10px;
  }
}
</style>
