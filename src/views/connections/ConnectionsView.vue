<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch,
} from "vue";
import {
  Cable,
  Plus,
  ArrowUpRight,
  Check,
  KeyRound,
  ShieldCheck,
  Pencil,
  Trash2,
  Zap,
  Eye,
  EyeOff,
  LoaderCircle,
  RefreshCw,
  ChevronDown,
} from "lucide-vue-next";
import { ElMessageBox } from "element-plus";
import AppDialog from "../../components/AppDialog.vue";
import ApiConfigurationTutorial from "../../components/ApiConfigurationTutorial.vue";
import { readApiTutorials, type ApiTutorial } from "../../core/app/tutorial";
import { useWorkspaceStore } from "../../stores/workspace";
import { repository } from "../../data/repositories";
import { validateRecord } from "../../data/repositories/validation";
import {
  saveCloudConnection,
  deleteCloudConnection,
} from "../../core/account/private-vault";
import { authState, AuthApiError } from "../../core/auth/session";
import { credentials } from "../../core/security/credentials";
import { getProvider } from "../../data/providers";
import { uid, type AiConnection } from "../../data/models";
import {
  providerPresets as presets,
  presetForUrl,
  connectionModelWarning,
} from "../../data/providers/presets";
import { safeError } from "../../core/error";
import { listConnectionModels } from "../../core/network/models";
const store = useWorkspaceStore();
const tutorials = ref<Record<string, ApiTutorial>>({});
const tutorialRequest = new AbortController();
onMounted(async () => {
  try {
    const values = await readApiTutorials(tutorialRequest.signal);
    if (!tutorialRequest.signal.aborted)
      tutorials.value = Object.fromEntries(
        values.map((value) => [value.providerId, value]),
      );
  } catch {
    /* Optional guidance must not prevent configuring a connection. */
  }
});
onBeforeUnmount(() => tutorialRequest.abort());
function currentAccount() {
  return `${authState.status}:${authState.user?.id || ""}:${authState.accessToken || ""}`;
}
function assertAccount(account: string) {
  if (currentAccount() !== account)
    throw new AuthApiError(
      "账号已切换，请在当前账号重新操作。",
      "SESSION_CHANGED",
    );
}
const editing = ref(false),
  saving = ref(false),
  testing = ref(""),
  error = ref(""),
  key = ref(""),
  showKey = ref(false),
  credentialRevision = ref(0);
const fetchedModels = ref<string[]>([]);
const serviceChoice = ref("openai");
const advancedOpen = ref(false);
const modelsLoading = ref(false);
const modelsMessage = ref("");
const modelsError = ref(false);
const result = reactive<
  Record<string, { ok: boolean; message: string; latency?: number }>
>({});
const form = reactive<AiConnection>(blank());
let controller: AbortController | undefined;
let modelsController: AbortController | undefined;
let disposed = false;
const accountSyncEnabled = computed(
  () => authState.status === "authenticated" && !!authState.user?.id,
);
function invalidateTest(connectionId: string) {
  delete result[connectionId];
  if (testing.value !== connectionId) return;
  controller?.abort();
  controller = undefined;
  testing.value = "";
}
function blank(): AiConnection {
  return {
    id: uid(),
    providerType: "openai",
    displayName: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    apiKeyRef: uid(),
    defaultModel: "gpt-4o-mini",
    enabled: true,
    requestTimeoutMs: 120000,
    maxRetries: 0,
    allowLocalHttp: false,
    supportsImages: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}
const selectedPreset = computed(() => presetForUrl(form.baseUrl));
const modelWarning = computed(() => connectionModelWarning(form));
const recommendedModel = computed(() =>
  selectedPreset.value?.type === form.providerType
    ? selectedPreset.value.model
    : "",
);
const modelOptions = computed(() => {
  const candidates = [
    form.defaultModel.trim(),
    recommendedModel.value,
    ...store.connections
      .filter(
        (connection) =>
          connection.baseUrl.replace(/\/+$/, "") ===
          form.baseUrl.trim().replace(/\/+$/, ""),
      )
      .map((connection) => connection.defaultModel),
    ...fetchedModels.value,
  ];
  return [...new Set(candidates.filter((model): model is string => !!model))];
});
const configuredModels = computed(() =>
  modelOptions.value.filter(
    (model) =>
      model !== recommendedModel.value && !fetchedModels.value.includes(model),
  ),
);
function useRecommendedModel() {
  if (recommendedModel.value) form.defaultModel = recommendedModel.value;
}
function resetModels() {
  modelsController?.abort();
  modelsController = undefined;
  modelsLoading.value = false;
  fetchedModels.value = [];
  modelsMessage.value = "";
  modelsError.value = false;
}
watch(() => [form.baseUrl, form.providerType, key.value], resetModels, {
  flush: "sync",
});
watch(
  () => [
    form.baseUrl,
    form.providerType,
    form.defaultModel,
    form.requestTimeoutMs,
    form.enabled,
    form.allowLocalHttp,
    form.supportsImages,
    key.value,
  ],
  () => {
    if (editing.value) invalidateTest(form.id);
  },
  { flush: "sync" },
);
const isExisting = computed(() =>
  store.connections.some((c) => c.id === form.id),
);
const isDev = import.meta.env.DEV;
function open(connection?: AiConnection, preset?: (typeof presets)[number]) {
  editing.value = false;
  resetModels();
  Object.assign(form, blank(), connection ? { ...connection } : {});
  if (form.supportsImages === undefined) form.supportsImages = true;
  if (preset)
    Object.assign(form, {
      displayName: preset.name,
      providerType: preset.type,
      baseUrl: preset.url,
      defaultModel: preset.model,
    });
  if (!form.defaultModel.trim()) useRecommendedModel();
  key.value = "";
  showKey.value = false;
  error.value = "";
  serviceChoice.value =
    selectedPreset.value?.type === form.providerType
      ? selectedPreset.value.id
      : "custom";
  advancedOpen.value = serviceChoice.value === "custom";
  editing.value = true;
}
function selectService(event: Event) {
  const id = (event.target as HTMLSelectElement).value;
  const preset = presets.find((item) => item.id === id);
  serviceChoice.value = id;
  advancedOpen.value = !preset;
  if (!preset) return;
  if (
    !form.displayName.trim() ||
    form.displayName === selectedPreset.value?.name
  )
    form.displayName = preset.name;
  Object.assign(form, {
    providerType: preset.type,
    baseUrl: preset.url,
    defaultModel: preset.model,
  });
}
function revealInvalidField(event: Event) {
  if (!(event.target instanceof HTMLElement)) return;
  const details = event.target.closest("details");
  if (details) {
    details.open = true;
    advancedOpen.value = true;
  }
}
function close() {
  if (saving.value) return;
  editing.value = false;
  key.value = "";
  resetModels();
  error.value = "";
}
function available(connection: AiConnection) {
  void credentialRevision.value;
  return credentials.has(connection.apiKeyRef);
}
function credentialHint(connection: AiConnection) {
  void credentialRevision.value;
  const status = credentials.status(connection.apiKeyRef);
  if (status === "legacy")
    return "旧版口令凭据需重新输入一次 Key，之后会自动恢复";
  if (status === "unavailable") return "本机凭据恢复失败，请重新输入一次 Key";
  return status === "ready"
    ? "Key 已加密保存，可随账号同步"
    : "填写 Key 后加密保存并同步到账号";
}
async function fetchModels() {
  if (modelsLoading.value) return;
  if (!key.value.trim() && !credentials.has(form.apiKeyRef)) {
    modelsError.value = true;
    modelsMessage.value = "请先填写 API Key，再获取此账户可用的模型。";
    return;
  }
  const current = new AbortController();
  modelsController = current;
  modelsLoading.value = true;
  modelsError.value = false;
  modelsMessage.value = "";
  try {
    const models = await listConnectionModels(
      { ...form },
      {
        key: key.value,
        signal: current.signal,
      },
    );
    if (modelsController !== current || current.signal.aborted) return;
    fetchedModels.value = models;
    modelsMessage.value = models.length
      ? `已找到 ${models.length} 个模型。`
      : "未找到模型，可手动填写。";
  } catch (cause) {
    if (modelsController !== current || current.signal.aborted) return;
    modelsError.value = true;
    modelsMessage.value = `获取失败：${safeError(cause).safeMessage} 可手动填写模型。${selectedPreset.value?.id === "doubao" ? " 请先在火山方舟开通模型。" : ""}`;
  } finally {
    if (modelsController === current) {
      modelsLoading.value = false;
      modelsController = undefined;
    }
  }
}
function validate() {
  if (!form.displayName.trim() || !form.defaultModel.trim())
    throw new Error("请填写连接名称与默认模型。");
  const url = new URL(form.baseUrl);
  if (url.username || url.password || url.search || url.hash)
    throw new Error("服务地址不能包含账号、密码、查询参数或片段。");
  if (
    url.protocol !== "https:" &&
    !(
      isDev &&
      form.allowLocalHttp &&
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
  )
    throw new Error("请使用 HTTPS 服务地址；本地 HTTP 仅在开发环境显式开启。");
}
async function save() {
  if (saving.value) return;
  saving.value = true;
  error.value = "";
  const account = currentAccount();
  try {
    validate();
    const inputState = JSON.stringify(form);
    const connection = validateRecord<AiConnection>(
      "connections",
      {
        ...form,
        displayName: form.displayName.trim(),
        baseUrl: form.baseUrl.trim().replace(/\/+$/, ""),
        defaultModel: form.defaultModel.trim(),
        updatedAt: Date.now(),
      },
      false,
    );
    const apiKey = key.value.trim();
    if (apiKey) {
      const storageNotice = accountSyncEnabled.value
        ? "API Key 将在本机加密保存，并默认同步到当前实例的账号服务器。云端由服务器管理密钥，并非端到端加密。"
        : "保存后，API Key 将在本机加密保存；登录账号后会按现有机制默认同步到当前实例的账号服务器。";
      try {
        await ElMessageBox.confirm(
          `${storageNotice}\n\n加密仍有泄露风险：设备、服务器或第三方遭到攻击，可能导致密钥被盗用、产生费用。\n\n建议设置服务商额度上限和最小权限，定期撤销旧密钥并重新生成；发现异常用量或疑似泄露，请立即撤销。\n\n确认表示同意本次保存${accountSyncEnabled.value ? "与同步" : ""}，不免除运营方依法应承担的责任。`,
          "API Key 安全提醒",
          {
            confirmButtonText: accountSyncEnabled.value
              ? "同意保存并同步"
              : "已了解，保存到本机",
            cancelButtonText: "返回修改",
            type: "warning",
            customClass: "api-key-risk-dialog",
            distinguishCancelAndClose: true,
            closeOnClickModal: false,
            autofocus: false,
          },
        );
      } catch (cause) {
        if (cause === "cancel" || cause === "close") return;
        throw cause;
      }
      if (disposed) return;
      assertAccount(account);
      if (
        !editing.value ||
        JSON.stringify(form) !== inputState ||
        key.value.trim() !== apiKey
      )
        throw new Error("连接信息已变化，请核对后重新保存并确认。");
    }
    invalidateTest(connection.id);
    await saveCloudConnection(connection, apiKey || undefined);
    assertAccount(account);
    credentialRevision.value++;
    await store.refresh();
    saving.value = false;
    close();
    store.notify("连接已保存，可以测试或分配给 AI 伙伴。", "success");
  } catch (e) {
    error.value = e instanceof Error ? e.message : "保存失败，请检查输入。";
  } finally {
    saving.value = false;
  }
}
async function test(connection: AiConnection) {
  if (testing.value) return;
  if (!available(connection)) {
    open(connection);
    error.value = "请先填写并保存 API Key，之后重新打开会自动恢复。";
    return;
  }
  testing.value = connection.id;
  delete result[connection.id];
  const current = new AbortController();
  controller = current;
  try {
    const health = await getProvider(connection.providerType).testConnection(
      { ...connection },
      current.signal,
    );
    if (controller !== current || current.signal.aborted) return;
    result[connection.id] = {
      ok: health.ok,
      message: health.message,
      latency: health.latencyMs,
    };
  } catch (e) {
    if (controller !== current || current.signal.aborted) return;
    result[connection.id] = { ok: false, message: safeError(e).safeMessage };
  } finally {
    if (controller === current) {
      testing.value = "";
      controller = undefined;
    }
  }
}
async function remove(connection: AiConnection) {
  const account = currentAccount();
  try {
    await ElMessageBox.confirm(
      "将删除此连接及账号云端、本机保存的 Key。已被伙伴使用的连接需要先解除关联。",
      "删除连接？",
      { confirmButtonText: "删除", cancelButtonText: "取消", type: "warning" },
    );
    assertAccount(account);
    invalidateTest(connection.id);
    await repository.assertConnectionDeletable(connection.id);
    assertAccount(account);
    await deleteCloudConnection(connection.id);
    assertAccount(account);
    credentialRevision.value++;
    await store.refresh();
    store.notify("连接已删除", "success");
  } catch (e) {
    if (e instanceof Error) store.notify(e.message, "error");
  }
}
const credentialChanged = () => {
  credentialRevision.value++;
};
onMounted(() =>
  window.addEventListener("stellatalk:credentials", credentialChanged),
);
onBeforeUnmount(() => {
  disposed = true;
  controller?.abort();
  controller = undefined;
  resetModels();
  key.value = "";
  window.removeEventListener("stellatalk:credentials", credentialChanged);
});
</script>
<template>
  <div class="page connections-page">
    <header class="page-heading collection-heading">
      <h1>
        AI 连接
        <span class="badge neutral">{{ store.connections.length }}</span>
      </h1>
      <div class="inline-actions">
        <button
          class="btn primary"
          data-onboarding="connection-create"
          @click="open()"
        >
          <Plus :size="16" />添加连接
        </button>
      </div>
    </header>
    <div v-if="store.connections.length" class="connection-list">
      <article
        v-for="connection in store.connections"
        :key="connection.id"
        class="card connection-card"
      >
        <div class="connection-main">
          <span class="provider-glyph">{{
            presetForUrl(connection.baseUrl)?.glyph || "⌘"
          }}</span>
          <div class="connection-title">
            <h3>
              {{ connection.displayName }}
              <span class="badge" :class="{ neutral: !available(connection) }"
                ><span class="tiny-dot" />{{
                  !connection.enabled
                    ? "已停用"
                    : available(connection)
                      ? "凭据就绪"
                      : "等待凭据"
                }}</span
              >
            </h3>
            <p>{{ connection.baseUrl }}</p>
            <span
              >{{ connection.defaultModel }} ·
              {{
                connection.providerType === "openai"
                  ? "OpenAI 兼容协议"
                  : connection.providerType === "anthropic"
                    ? "Anthropic 原生协议"
                    : "Gemini 原生协议"
              }}</span
            >
          </div>
          <div class="inline-actions">
            <button
              class="btn icon"
              aria-label="编辑连接"
              @click="open(connection)"
            >
              <Pencil :size="15" /></button
            ><button
              class="btn icon"
              aria-label="删除连接"
              @click="remove(connection)"
            >
              <Trash2 :size="15" />
            </button>
          </div>
        </div>
        <p
          v-if="connectionModelWarning(connection)"
          class="error-text connection-model-warning"
          role="note"
        >
          {{ connectionModelWarning(connection) }}
        </p>
        <div class="connection-actions">
          <span
            v-if="result[connection.id]"
            :class="result[connection.id]?.ok ? 'help-text' : 'error-text'"
            role="status"
            ><Check v-if="result[connection.id]?.ok" :size="13" />{{
              result[connection.id]?.message
            }}
            <template v-if="result[connection.id]?.latency"
              >· {{ result[connection.id]?.latency }} ms</template
            ></span
          ><span v-else class="help-text"
            ><ShieldCheck :size="13" />{{ credentialHint(connection) }}</span
          >
          <div class="inline-actions">
            <button
              v-if="!available(connection)"
              class="btn small secondary"
              @click="open(connection)"
            >
              <KeyRound :size="13" />输入 Key</button
            ><button
              class="btn small"
              :disabled="!!testing || !connection.enabled"
              @click="test(connection)"
            >
              <LoaderCircle
                v-if="testing === connection.id"
                :size="13"
                class="spin"
              /><Zap v-else :size="13" />{{
                testing === connection.id ? "测试中…" : "测试连接"
              }}
            </button>
          </div>
        </div>
      </article>
    </div>
    <div v-else class="card empty-state">
      <Cable :size="34" :stroke-width="1.4" />
      <h2>暂无 AI 连接</h2>
      <button class="btn primary" @click="open()">
        <Plus :size="16" />添加第一个连接
      </button>
    </div>
    <details class="provider-section" :open="!store.connections.length">
      <summary class="provider-heading">
        <div>
          <h2>常用服务</h2>
          <p>选择服务商，快速添加连接</p>
        </div>
        <ChevronDown :size="17" />
      </summary>
      <div class="provider-grid">
        <article
          v-for="preset in presets"
          :key="preset.name"
          class="card provider-service-card"
          :data-provider-id="preset.id"
        >
          <button
            class="provider-preset"
            type="button"
            @click="open(undefined, preset)"
          >
            <span class="preset-glyph">{{ preset.glyph }}</span>
            <div>
              <strong>{{ preset.name }}</strong
              ><span>{{ preset.note }}</span>
            </div>
            <ArrowUpRight :size="15" />
          </button>
          <ApiConfigurationTutorial :tutorial="tutorials[preset.id]" />
        </article>
      </div>
    </details>
    <details class="connection-notes">
      <summary><ShieldCheck :size="16" />连接与凭据说明</summary>
      <p>
        消息将直接发送到你填写的第三方服务地址。服务需允许浏览器跨域访问；测试连接会发送一条少量输出的真实请求。API
        Key
        在本机和账号云端加密保存，重新登录后可恢复；导出的备份文件不包含凭据。
        加密仍有泄露风险，建议设置服务商额度上限，定期撤销旧密钥并重新生成。
      </p>
    </details>
    <AppDialog
      v-if="editing"
      compact
      :title="isExisting ? '编辑 AI 连接' : '添加 AI 连接'"
      @close="close"
      ><form
        id="connection-form"
        data-onboarding-editor="connections"
        class="form-grid connection-form"
        @submit.prevent="save"
        @invalid.capture="revealInvalidField"
      >
        <div class="field">
          <label for="connection-service">AI 服务</label>
          <select
            id="connection-service"
            :value="serviceChoice"
            @change="selectService"
          >
            <option
              v-for="preset in presets"
              :key="preset.id"
              :value="preset.id"
            >
              {{ preset.name }}
            </option>
            <option value="custom">自定义服务</option>
          </select>
        </div>
        <div class="field full">
          <div class="field-heading">
            <label for="connection-key"
              >服务密钥<span v-if="isExisting" class="muted"
                >留空不修改</span
              ></label
            >
            <a
              v-if="selectedPreset"
              :href="selectedPreset.consoleUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="text-action service-help"
              >创建 API Key ↗</a
            >
          </div>
          <div class="key-input">
            <input
              id="connection-key"
              aria-label="API Key"
              aria-describedby="connection-key-risk-note"
              v-model="key"
              :type="showKey ? 'text' : 'password'"
              autocomplete="off"
              spellcheck="false"
              :placeholder="
                isExisting ? '输入新的密钥' : '粘贴服务商提供的密钥'
              "
            /><button
              type="button"
              class="btn icon"
              :aria-label="showKey ? '隐藏 Key' : '显示 Key'"
              @click="showKey = !showKey"
            >
              <EyeOff v-if="showKey" :size="16" /><Eye v-else :size="16" />
            </button>
          </div>
          <p id="connection-key-risk-note" class="help-text key-risk-note">
            {{
              accountSyncEnabled
                ? "Key 默认加密保存并同步到账号服务器。"
                : "Key 在本机加密保存，登录后默认同步。"
            }}加密仍有泄露风险，建议限制额度并定期更换密钥。
          </p>
        </div>
        <div class="field full">
          <div class="field-heading">
            <label for="connection-model">模型</label>
            <div class="model-tools">
              <button
                class="text-action"
                type="button"
                :disabled="modelsLoading"
                @click="fetchModels"
              >
                <LoaderCircle
                  v-if="modelsLoading"
                  :size="13"
                  class="spin"
                /><RefreshCw v-else :size="13" />{{
                  modelsLoading ? "获取中…" : "获取模型"
                }}
              </button>
            </div>
          </div>
          <p
            v-if="modelWarning"
            class="error-text connection-model-warning"
            role="note"
          >
            {{ modelWarning }}
          </p>
          <div
            class="model-input"
            :class="{ 'single-model': !fetchedModels.length }"
          >
            <input
              id="connection-model"
              v-model="form.defaultModel"
              required
              placeholder="选择模型或输入名称"
            />
            <select
              v-show="fetchedModels.length > 0"
              v-model="form.defaultModel"
              aria-label="从列表选择默认模型"
              :disabled="!modelOptions.length"
            >
              <option disabled value="">选择模型</option>
              <optgroup v-if="fetchedModels.length" label="服务返回的模型">
                <option
                  v-for="model in fetchedModels"
                  :key="model"
                  :value="model"
                >
                  {{ model }}
                </option>
              </optgroup>
              <optgroup
                v-if="
                  recommendedModel && !fetchedModels.includes(recommendedModel)
                "
                label="服务预设（需开通）"
              >
                <option :value="recommendedModel">
                  {{ recommendedModel }}
                </option>
              </optgroup>
              <optgroup
                v-if="configuredModels.length"
                label="当前填写 / 已保存"
              >
                <option
                  v-for="model in configuredModels"
                  :key="model"
                  :value="model"
                >
                  {{ model }}
                </option>
              </optgroup>
            </select>
          </div>
          <div v-if="recommendedModel" class="model-recommendation">
            <button
              v-if="form.defaultModel !== recommendedModel"
              class="text-action"
              type="button"
              @click="useRecommendedModel"
            >
              使用默认模型
            </button>
          </div>
          <p
            v-if="modelsMessage"
            :class="modelsError ? 'error-text' : 'help-text'"
            role="status"
          >
            {{ modelsMessage }}
          </p>
        </div>
        <details
          class="connection-options full"
          :open="advancedOpen"
          @toggle="advancedOpen = ($event.target as HTMLDetailsElement).open"
        >
          <summary>更多设置</summary>
          <div class="form-grid">
            <div class="field">
              <label for="connection-name">连接名称</label>
              <input
                id="connection-name"
                v-model="form.displayName"
                required
                maxlength="80"
                placeholder="例如：我的 DeepSeek"
              />
            </div>
            <div class="field">
              <label for="connection-provider">服务协议</label
              ><select
                id="connection-provider"
                v-model="form.providerType"
                @change="serviceChoice = 'custom'"
              >
                <option value="openai">OpenAI 兼容协议</option>
                <option value="anthropic">Anthropic 原生协议</option>
                <option value="gemini">Gemini 原生协议</option>
              </select>
            </div>
            <div class="field full">
              <label for="connection-url">服务地址</label
              ><input
                id="connection-url"
                v-model="form.baseUrl"
                @input="serviceChoice = 'custom'"
                required
                type="url"
                placeholder="https://api.example.com/v1"
              />
            </div>
            <div class="field">
              <label for="connection-timeout">等待时间（秒）</label
              ><input
                id="connection-timeout"
                :value="form.requestTimeoutMs / 1000"
                type="number"
                min="10"
                max="600"
                @input="
                  form.requestTimeoutMs =
                    Number(($event.target as HTMLInputElement).value) * 1000
                "
              />
            </div>
            <div class="toggle-row full">
              <label for="connection-images"
                ><strong>启用图片理解</strong>
                <p>发送图片给所选服务。</p></label
              >
              <input
                id="connection-images"
                v-model="form.supportsImages"
                type="checkbox"
              />
            </div>
            <div class="toggle-row">
              <label for="connection-enabled"><strong>启用此连接</strong></label
              ><input
                id="connection-enabled"
                v-model="form.enabled"
                type="checkbox"
              />
            </div>
            <label v-if="isDev" class="help-text full"
              ><input v-model="form.allowLocalHttp" type="checkbox" /> 允许本地
              HTTP（仅开发环境的 localhost / 127.0.0.1）</label
            >
          </div>
        </details>
        <p class="help-text connection-privacy full">
          填写或更换 Key 后，保存前需确认安全提醒；使用所选服务可能计费。
        </p>
        <p v-if="error" class="error-text full" role="alert">{{ error }}</p>
      </form>
      <template #footer
        ><button class="btn" :disabled="saving" @click="close">取消</button
        ><button
          class="btn primary"
          aria-label="保存连接"
          form="connection-form"
          :disabled="saving"
          type="submit"
        >
          {{ saving ? "正在保存…" : "保存" }}
        </button></template
      ></AppDialog
    >
  </div>
</template>
<style scoped>
.connections-page {
  max-width: 900px;
}
.collection-heading h1 {
  display: flex;
  align-items: center;
  gap: 9px;
}
.collection-heading .btn {
  border-radius: 999px;
}
.connection-notes {
  margin-top: 24px;
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.connection-notes > summary {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  cursor: pointer;
  list-style: none;
}
.connection-notes > summary::-webkit-details-marker {
  display: none;
}
.connection-notes p {
  max-width: 66ch;
  padding: 8px 0;
  line-height: 1.8;
}
.connection-form,
.connection-form .form-grid {
  grid-template-columns: minmax(0, 1fr);
}
.connection-form .field-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 28px;
  gap: 8px;
}
.field-heading > label,
.field-heading > .muted {
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.connection-form .text-action {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-size: calc(12px * var(--ui-font-scale, 1));
  text-decoration: none;
  cursor: pointer;
}
.connection-form .text-action:disabled {
  color: var(--muted);
  cursor: wait;
}
.connection-form .service-help {
  flex-shrink: 0;
}
.field-heading label > span {
  margin-left: 6px;
}
.connection-form .text-action:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.connection-form input:not([type="checkbox"]),
.connection-form select,
.connection-form .key-input > .btn {
  min-height: 44px;
}
.connection-form .key-input > .btn {
  top: 0;
}
.connection-form .connection-options > summary {
  min-height: 44px;
  padding: 13px 0;
}
.connection-form .model-recommendation:empty {
  display: none;
}
.connection-form .model-tools {
  justify-content: flex-start;
}
.connection-form .model-input.single-model {
  grid-template-columns: minmax(0, 1fr);
}
.connection-options {
  padding: 0 14px;
  border: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
  border-radius: 16px;
  background: color-mix(in srgb, var(--soft) 45%, var(--panel));
}
.connection-options > summary,
.model-help > summary {
  cursor: pointer;
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
  padding: calc(11px * var(--ui-space-scale, 1)) 0;
}
.connection-options > summary {
  color: var(--ink);
  font-weight: 500;
}
.connection-options > .form-grid {
  margin: calc(5px * var(--ui-space-scale, 1)) 0
    calc(12px * var(--ui-space-scale, 1));
}
.model-help {
  min-width: 0;
  flex: 1;
}
.model-help p + p {
  margin-top: calc(6px * var(--ui-space-scale, 1));
}
.connection-privacy {
  margin: 0;
}
.key-risk-note {
  margin: 8px 0 0;
  line-height: 1.7;
}
.connection-list {
  display: grid;
  gap: calc(15px * var(--ui-space-scale, 1));
}
.connection-card {
  min-width: 0;
  padding: calc(22px * var(--ui-space-scale, 1));
  border-color: color-mix(in srgb, var(--line) 65%, transparent);
  border-radius: 22px;
}
.connection-main {
  display: flex;
  align-items: flex-start;
  gap: calc(16px * var(--ui-space-scale, 1));
}
.provider-glyph {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 15px;
  color: var(--accent);
  background: var(--soft);
  font-size: 26px;
  flex-shrink: 0;
}
.connection-title {
  flex: 1;
  min-width: 0;
}
.connection-title h3 {
  font-size: calc(14px * var(--ui-font-scale, 1));
  display: flex;
  align-items: center;
  gap: calc(10px * var(--ui-space-scale, 1));
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}
.connection-title p {
  font-size: calc(11px * var(--ui-font-scale, 1));
  color: var(--muted);
  margin-top: 6px;
  overflow-wrap: anywhere;
}
.connection-title > span {
  font-size: calc(10px * var(--ui-font-scale, 1));
  color: var(--muted);
  display: block;
  margin-top: 3px;
}
.tiny-dot {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
}
.connection-actions {
  margin-top: 20px;
  padding: 12px 14px;
  border-radius: 14px;
  background: color-mix(in srgb, var(--soft) 70%, var(--panel));
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: calc(12px * var(--ui-space-scale, 1));
}
.connection-actions > span {
  display: flex;
  gap: calc(6px * var(--ui-space-scale, 1));
  align-items: center;
  flex-wrap: wrap;
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.connection-actions .btn {
  border-radius: 999px;
}
.connection-main > .inline-actions {
  flex-shrink: 0;
}
.connection-main > .inline-actions .btn {
  width: 36px;
  min-height: 36px;
  border-radius: 50%;
}
.provider-section {
  margin: 24px 0;
}
.provider-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 70px;
  padding: 16px 18px;
  border: 1px solid var(--line);
  border-radius: 20px;
  background: var(--panel);
  cursor: pointer;
  list-style: none;
}
.provider-heading::-webkit-details-marker {
  display: none;
}
.provider-heading h2 {
  font-size: calc(14px * var(--ui-font-scale, 1));
}
.provider-heading p {
  margin-top: 4px;
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.provider-heading > svg {
  color: var(--muted);
  transition: transform 0.18s ease;
}
.provider-section[open] .provider-heading > svg {
  transform: rotate(180deg);
}
.provider-section[open] .provider-grid {
  margin-top: 12px;
}
.provider-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: calc(13px * var(--ui-space-scale, 1));
}
.provider-preset {
  padding: calc(18px * var(--ui-space-scale, 1));
  display: flex;
  align-items: center;
  gap: calc(13px * var(--ui-space-scale, 1));
  text-align: left;
  transition: border-color 0.2s;
  min-width: 0;
  border-radius: 18px;
  width: 100%;
  background: transparent;
  border: 0;
  color: inherit;
  cursor: pointer;
}
.provider-service-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 0;
}
.provider-preset > div {
  min-width: 0;
  flex: 1;
  overflow-wrap: anywhere;
}
.provider-preset:hover {
  border-color: var(--accent);
}
.preset-glyph {
  font-size: 26px;
  width: 35px;
  text-align: center;
  color: var(--accent);
}
.provider-preset > div {
  flex: 1;
}
.provider-preset strong {
  display: block;
  font-size: calc(12px * var(--ui-font-scale, 1));
  font-weight: 500;
}
.provider-preset div > span {
  font-size: calc(10px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.provider-preset > svg {
  color: var(--muted);
}
.key-input {
  display: flex;
  position: relative;
}
.model-tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: calc(8px * var(--ui-space-scale, 1));
}
.model-input {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(120px, 40%);
  gap: calc(8px * var(--ui-space-scale, 1));
}
.model-input > * {
  min-width: 0;
}
.model-recommendation {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: calc(8px * var(--ui-space-scale, 1));
}
.model-recommendation p {
  min-width: 0;
  overflow-wrap: anywhere;
}
.model-recommendation code {
  font-family: inherit;
}
.key-input input {
  padding-right: 45px !important;
}
.key-input > .btn {
  position: absolute;
  right: 3px;
  top: 3px;
}
.spin {
  animation: spin 1.5s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@media (max-width: 760px) {
  .model-input {
    grid-template-columns: minmax(0, 1fr);
  }
  .connection-card {
    padding: 18px 16px;
  }
  .connection-main {
    gap: calc(11px * var(--ui-space-scale, 1));
    flex-wrap: nowrap;
  }
  .connection-title h3 {
    font-size: calc(14px * var(--ui-font-scale, 1));
  }
  .provider-glyph {
    width: 35px;
    height: 35px;
    font-size: 22px;
  }
  .connection-main > .inline-actions {
    margin-left: auto;
  }
  .connection-title p {
    font-size: calc(11px * var(--ui-font-scale, 1));
  }
  .connection-actions {
    align-items: flex-start;
    flex-direction: column;
    gap: calc(10px * var(--ui-space-scale, 1));
  }
  .connection-actions > .inline-actions {
    align-self: flex-end;
  }
  .provider-grid {
    grid-template-columns: 1fr 1fr;
    gap: calc(10px * var(--ui-space-scale, 1));
  }
  .provider-preset {
    padding: calc(13px * var(--ui-space-scale, 1))
      calc(10px * var(--ui-space-scale, 1));
    gap: calc(8px * var(--ui-space-scale, 1));
  }
  .provider-preset strong {
    font-size: calc(11px * var(--ui-font-scale, 1));
  }
  .provider-preset div > span {
    font-size: calc(8px * var(--ui-font-scale, 1));
  }
  .provider-preset > svg {
    width: 12px;
  }
  .preset-glyph {
    font-size: 23px;
    width: 23px;
  }
  .collection-heading > .inline-actions > .btn {
    font-size: calc(11px * var(--ui-font-scale, 1));
    padding: 8px 10px;
  }
  .connection-title {
    min-width: 0;
  }
  .connection-main > .inline-actions .btn {
    width: 32px;
    height: 36px;
    min-height: 36px;
    padding: 7px;
  }
}
@media (max-width: 390px) {
  .connection-main {
    display: grid;
    grid-template-columns: 36px minmax(0, 1fr) auto;
    gap: 9px;
  }
  .connection-main > .inline-actions {
    flex-direction: column;
    gap: 3px;
  }
  .provider-preset > svg {
    display: none;
  }
}
</style>
