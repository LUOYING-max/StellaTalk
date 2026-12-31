<script setup lang="ts">
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  shallowRef,
  watch,
} from "vue";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  Circle,
  FolderOpen,
  LoaderCircle,
  MessageSquare,
  Monitor,
  MoreHorizontal,
  Plus,
  RefreshCw,
  ScanLine,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Unplug,
  X,
} from "lucide-vue-next";
import AppDialog from "../../components/AppDialog.vue";
import DshAttributionDialog from "../../components/DshAttributionDialog.vue";
import QrScannerDialog from "../../components/QrScannerDialog.vue";
import { authState } from "../../core/auth/session";
import {
  asMap,
  DshClient,
  dshMessageText,
  type DshLogEvent,
  type DshPendingRequest,
  type DshSessionSummary,
  type DshUpdate,
} from "../../core/dsh/client";
import {
  beginDshGatewayLogin,
  cancelDshGatewayLogin,
  dshHostCookie,
  forgetDshHost,
  listDshHosts,
  loginDshHost,
  pollDshGatewayLogin,
  selectDshHost,
  selectedDshHost,
  type DshHost,
  type DshGatewayLoginResult,
  type DshGatewayPending,
} from "../../core/dsh/hosts";
import { parseDshQrPayload } from "../../core/dsh/qr";
import { dshPresentationEvents } from "../../core/dsh/presentation";
import { supportsDshNative } from "../../core/dsh/transport";

const native = supportsDshNative();
const preview = inject("stellatalk:swipe-preview", false);
const hosts = ref<DshHost[]>([]);
const selectedId = ref("");
const selectedHost = computed(() =>
  hosts.value.find((host) => host.id === selectedId.value),
);
const sessions = ref<DshSessionSummary[]>([]);
const update = shallowRef<DshUpdate>({ connection: "closed", error: "" });
const session = computed(() => update.value.session);
const loading = ref(false);
const connecting = ref(false);
const refreshing = ref(false);
const editing = ref(false);
const scanning = ref(false);
const gatewayPending = shallowRef<DshGatewayPending>();
const saving = ref(false);
const managing = ref(false);
const attributionOpen = ref(false);
const connectionActions = ref(false);
const mobileList = ref(true);
const error = ref("");
const formError = ref("");
const prompt = ref("");
const sending = ref(false);
const stopping = ref(false);
const historyLoading = ref(false);
const creating = ref(false);
const createDialog = ref(false);
const cwd = ref("");
const removing = ref<DshHost>();
const deleting = ref(false);
const messagesElement = ref<HTMLElement>();
const promptElement = ref<HTMLTextAreaElement>();
const form = reactive({
  id: "",
  name: "",
  launchUrl: "",
  password: "",
  fromScan: false,
  hostHeader: "",
  advanced: false,
});
const answers = reactive<
  Record<string, { selected: string[]; custom: string }>
>({});
function openAttribution() {
  connectionActions.value = false;
  attributionOpen.value = true;
}
const answering = ref("");
let client: DshClient | undefined;
let alive = true;
let epoch = 0;
let sessionEpoch = 0;
let loginEpoch = 0;
let loginAbort: AbortController | undefined;
let approvalTimer: ReturnType<typeof setTimeout> | undefined;
let pendingSend:
  { sessionId: string; text: string; requestId: string } | undefined;

const status = computed(() =>
  connecting.value
    ? "连接中"
    : {
        connecting: "连接中",
        connected: "已连接",
        reconnecting: "重新连接中",
        unauthorized: "需要重新登录",
        closed: "未连接",
      }[update.value.connection],
);
const connected = computed(() => update.value.connection === "connected");
const canSend = computed(
  () =>
    connected.value &&
    session.value?.synced &&
    prompt.value.trim() &&
    !sending.value,
);
const officialUrl = computed(() => {
  try {
    return parseDshQrPayload(form.launchUrl).launchUrl;
  } catch {
    return "";
  }
});
const usesGateway = computed(() => {
  try {
    return parseDshQrPayload(form.launchUrl).kind !== "launch-token";
  } catch {
    return true;
  }
});
const scannedAddress = computed(() => {
  if (!form.fromScan) return "";
  try {
    return parseDshQrPayload(form.launchUrl).baseUrl;
  } catch {
    return "";
  }
});
const entries = computed(() =>
  dshPresentationEvents(session.value?.events ?? []).filter((event) =>
    event.type === "tool/call"
      ? true
      : event.type === "turn/end"
        ? Boolean(endedReason(event))
        : ["user/message", "assistant/message"].includes(event.type) &&
          Boolean(message(event) || reasoning(event)),
  ),
);
const empty = computed(
  () =>
    !entries.value.length && !session.value?.draft && !session.value?.reasoning,
);

function failure(cause: unknown, fallback = "操作未完成，请稍后重试。") {
  return cause instanceof Error ? cause.message : fallback;
}
function eventMessage(event: DshLogEvent) {
  return event.type === "user/message" && Array.isArray(event.data.content)
    ? event.data
    : (event.data.message ?? event.data);
}
function message(event: DshLogEvent) {
  return dshMessageText(eventMessage(event));
}
function reasoning(event: DshLogEvent) {
  return dshMessageText(eventMessage(event), "reasoning");
}
function toolResult(event: DshLogEvent) {
  return session.value?.events.find(
    (item) =>
      item.type === "tool/result" &&
      asMap(item.data.message).toolCallId === event.data.callId,
  );
}
function toolState(event: DshLogEvent) {
  const result = toolResult(event);
  if (result)
    return result.data.error || asMap(result.data.message).isError
      ? "执行失败"
      : "已完成";
  if (
    session.value?.requests.some(
      (request) => request.callId === event.data.callId,
    )
  )
    return "等待确认";
  if (!session.value?.synced) return "同步中";
  if (!session.value.running) return "已结束";
  return "执行中";
}
function toolText(event: DshLogEvent) {
  const result = toolResult(event);
  return result
    ? dshMessageText(result.data.message) ||
        (result.data.error ? "主机报告工具执行失败。" : "执行结束。")
    : "";
}
function endedReason(event: DshLogEvent) {
  const reason = asMap(event.data.reason);
  if (reason.kind === "aborted") return "本次执行已中断";
  if (reason.kind === "failed" || reason.kind === "error")
    return "本次执行未完成，请检查主机状态";
  return "";
}
function scrollToEnd() {
  const element = messagesElement.value;
  if (element) element.scrollTop = element.scrollHeight;
}
function resizePrompt() {
  const element = promptElement.value;
  if (!element) return;
  element.style.height = "auto";
  element.style.height = `${Math.min(element.scrollHeight, 144)}px`;
}
function promptKeydown(event: KeyboardEvent) {
  if (
    event.key === "Enter" &&
    !event.shiftKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey &&
    !event.isComposing &&
    event.keyCode !== 229
  ) {
    event.preventDefault();
    void send();
  }
}

async function loadHosts() {
  const version = ++epoch;
  loading.value = true;
  try {
    const result = await listDshHosts();
    const selected = await selectedDshHost();
    if (!alive || version !== epoch) return;
    hosts.value = result;
    const target = result.find((host) => host.id === selected) ?? result[0];
    if (target) {
      selectedId.value = target.id;
      if (!preview) await connectHost(target);
    }
  } catch (cause) {
    if (alive && version === epoch) error.value = failure(cause);
  } finally {
    if (alive) loading.value = false;
  }
}
async function disconnect() {
  epoch++;
  sessionEpoch++;
  const previous = client;
  client = undefined;
  update.value = { connection: "closed", error: "" };
  sessions.value = [];
  connecting.value = false;
  refreshing.value = false;
  sending.value = false;
  stopping.value = false;
  historyLoading.value = false;
  creating.value = false;
  createDialog.value = false;
  answering.value = "";
  for (const key of Object.keys(answers)) delete answers[key];
  prompt.value = "";
  pendingSend = undefined;
  await previous?.close();
}
async function connectHost(host: DshHost) {
  await disconnect();
  selectedId.value = host.id;
  if (!native) return;
  const version = ++epoch;
  connecting.value = true;
  error.value = "";
  let connectingClient: DshClient | undefined;
  try {
    const cookie = await dshHostCookie(host);
    if (!alive || version !== epoch) return;
    connectingClient = new DshClient(host, cookie, (state) => {
      if (alive && version === epoch) update.value = state;
    });
    client = connectingClient;
    await connectingClient.connect();
    if (!alive || version !== epoch) {
      await connectingClient.close();
      return;
    }
    await selectDshHost(host.id);
    await refreshSessions();
  } catch (cause) {
    if (alive && version === epoch) error.value = failure(cause);
  } finally {
    if (alive && version === epoch) connecting.value = false;
  }
}
async function refreshSessions() {
  const current = client,
    version = epoch;
  if (!current) return;
  refreshing.value = true;
  try {
    const result = await current.listSessions();
    if (alive && version === epoch) sessions.value = result;
  } catch (cause) {
    if (alive && version === epoch) error.value = failure(cause);
  } finally {
    if (alive && version === epoch) refreshing.value = false;
  }
}
async function openSession(id: string) {
  const current = client,
    version = ++sessionEpoch;
  if (!current) return;
  error.value = "";
  prompt.value = "";
  sending.value = false;
  stopping.value = false;
  historyLoading.value = false;
  answering.value = "";
  pendingSend = undefined;
  try {
    await current.follow(id);
    if (alive && version === sessionEpoch) {
      mobileList.value = false;
      await nextTick();
      scrollToEnd();
    }
  } catch (cause) {
    if (alive && version === sessionEpoch) error.value = failure(cause);
  }
}
function openForm(host?: DshHost) {
  cancelApproval();
  Object.assign(form, {
    id: host?.id ?? "",
    name: host?.name ?? "",
    launchUrl: "",
    password: "",
    fromScan: false,
    hostHeader: host?.hostHeader ?? "",
    advanced: Boolean(host?.hostHeader),
  });
  formError.value = "";
  editing.value = true;
}
function openScanner() {
  openForm();
  editing.value = false;
  scanning.value = true;
}
function manualConnection() {
  scanning.value = false;
  form.fromScan = false;
  editing.value = true;
}
function rescanHost() {
  if (saving.value) return;
  cancelApproval();
  form.launchUrl = "";
  form.password = "";
  form.fromScan = false;
  formError.value = "";
  editing.value = false;
  scanning.value = true;
}
function scannedHost(raw: string) {
  scanning.value = false;
  editing.value = true;
  formError.value = "";
  try {
    const parsed = parseDshQrPayload(raw);
    form.launchUrl = parsed.launchUrl;
    form.fromScan = true;
    form.name ||= "我的电脑";
  } catch (cause) {
    formError.value = failure(cause);
  }
}
function cancelApproval() {
  loginEpoch++;
  loginAbort?.abort();
  loginAbort = undefined;
  if (approvalTimer) clearTimeout(approvalTimer);
  approvalTimer = undefined;
  if (gatewayPending.value) cancelDshGatewayLogin(gatewayPending.value);
  gatewayPending.value = undefined;
}
function closeForm() {
  if (!saving.value) {
    cancelApproval();
    editing.value = false;
    form.launchUrl = "";
    form.password = "";
  }
}
async function finishHostLogin(host: DshHost, version: number) {
  if (!alive || version !== loginEpoch) return;
  const savedHosts = await listDshHosts();
  if (!alive || version !== loginEpoch) return;
  hosts.value = savedHosts;
  form.launchUrl = "";
  form.password = "";
  gatewayPending.value = undefined;
  editing.value = false;
  saving.value = false;
  await connectHost(host);
}
async function acceptGatewayResult(
  result: DshGatewayLoginResult,
  version: number,
) {
  if (!alive || version !== loginEpoch) {
    if (result.kind === "pending") cancelDshGatewayLogin(result.pending);
    return;
  }
  if (result.kind === "connected") {
    await finishHostLogin(result.host, version);
    return;
  }
  gatewayPending.value = result.pending;
  // A ticket is single use. Keep only the public approval handle while waiting.
  form.launchUrl = "";
  form.password = "";
  approvalTimer = setTimeout(() => void pollApproval(version), 2000);
}
async function pollApproval(version: number) {
  approvalTimer = undefined;
  const pending = gatewayPending.value;
  if (!alive || version !== loginEpoch || !pending) return;
  try {
    if (Date.now() >= pending.expiresAt) {
      throw new Error("配对已过期，请重新扫描电脑上的二维码。");
    }
    await acceptGatewayResult(await pollDshGatewayLogin(pending), version);
  } catch (cause) {
    if (!alive || version !== loginEpoch) return;
    cancelApproval();
    form.fromScan = false;
    formError.value = failure(cause);
  }
}
async function saveHost() {
  if (saving.value || gatewayPending.value || !native || preview) return;
  cancelApproval();
  saving.value = true;
  formError.value = "";
  const version = loginEpoch;
  loginAbort = new AbortController();
  try {
    const parsed = parseDshQrPayload(form.launchUrl);
    const input = {
      name: form.name.trim() || "我的电脑",
      launchUrl: parsed.launchUrl,
      hostHeader: form.hostHeader,
      id: form.id || undefined,
      signal: loginAbort.signal,
    };
    if (parsed.kind === "launch-token") {
      await finishHostLogin(await loginDshHost(input), version);
    } else {
      const request = beginDshGatewayLogin({
        ...input,
        password: form.password,
      });
      form.password = "";
      await acceptGatewayResult(await request, version);
    }
  } catch (cause) {
    if (alive && version === loginEpoch) formError.value = failure(cause);
  } finally {
    if (alive && version === loginEpoch) saving.value = false;
  }
}
async function removeHost() {
  const host = removing.value;
  if (!host || deleting.value) return;
  deleting.value = true;
  try {
    if (selectedId.value === host.id) {
      await disconnect();
      selectedId.value = "";
    }
    await forgetDshHost(host);
    if (!alive) return;
    hosts.value = await listDshHosts();
    removing.value = undefined;
  } catch (cause) {
    if (alive) error.value = failure(cause);
  } finally {
    if (alive) deleting.value = false;
  }
}
async function newSession() {
  const current = client,
    version = epoch;
  if (!current || creating.value) return;
  creating.value = true;
  error.value = "";
  try {
    const id = await current.createSession(cwd.value);
    if (!alive || version !== epoch) return;
    createDialog.value = false;
    await refreshSessions();
    await openSession(id);
  } catch (cause) {
    if (alive && version === epoch) error.value = failure(cause);
  } finally {
    if (alive && version === epoch) creating.value = false;
  }
}
async function send() {
  const current = client,
    currentSession = session.value,
    version = sessionEpoch;
  if (!current || !currentSession || !canSend.value) return;
  sending.value = true;
  error.value = "";
  const value = prompt.value;
  if (
    !pendingSend ||
    pendingSend.sessionId !== currentSession.sessionId ||
    pendingSend.text !== value
  )
    pendingSend = {
      sessionId: currentSession.sessionId,
      text: value,
      requestId: crypto.randomUUID(),
    };
  try {
    await current.prompt(
      currentSession.sessionId,
      value,
      pendingSend.requestId,
    );
    if (!alive || version !== sessionEpoch) return;
    prompt.value = "";
    pendingSend = undefined;
    await nextTick();
    scrollToEnd();
  } catch (cause) {
    if (alive && version === sessionEpoch) error.value = failure(cause);
  } finally {
    if (alive && version === sessionEpoch) sending.value = false;
  }
}
async function stop() {
  const current = client,
    id = session.value?.sessionId,
    version = sessionEpoch;
  if (!current || !id || stopping.value) return;
  stopping.value = true;
  try {
    await current.stop(id);
  } catch (cause) {
    if (alive && version === sessionEpoch) error.value = failure(cause);
  } finally {
    if (alive && version === sessionEpoch) stopping.value = false;
  }
}
async function loadHistory() {
  if (!client || historyLoading.value) return;
  historyLoading.value = true;
  try {
    await client.history();
  } catch (cause) {
    if (alive) error.value = failure(cause);
  } finally {
    if (alive) historyLoading.value = false;
  }
}
function questionKey(request: DshPendingRequest, id: string) {
  return `${request.eventId}:${id}`;
}
function questionAnswer(request: DshPendingRequest, id: string) {
  return (answers[questionKey(request, id)] ??= { selected: [], custom: "" });
}
function toggleAnswer(
  request: DshPendingRequest,
  id: string,
  label: string,
  multi: boolean,
) {
  const answer = questionAnswer(request, id);
  answer.custom = "";
  answer.selected = multi
    ? answer.selected.includes(label)
      ? answer.selected.filter((item) => item !== label)
      : [...answer.selected, label]
    : [label];
}
async function answerRequest(request: DshPendingRequest, allow: boolean) {
  if (!client || answering.value) return;
  answering.value = request.eventId;
  error.value = "";
  try {
    const outcome =
      request.kind === "approval"
        ? { kind: "result", value: allow ? "allowed-once" : "rejected" }
        : !allow
          ? {
              kind: "rejected",
              error: { name: "UserQuestionError", message: "declined" },
            }
          : {
              kind: "result",
              value: {
                answers: request.questions.map((question) => {
                  const value = questionAnswer(request, question.id);
                  if (!value.selected.length && !value.custom.trim())
                    throw new Error("请先回答每个问题。");
                  return {
                    id: question.id,
                    selected: value.custom.trim() ? [] : value.selected,
                    ...(value.custom.trim()
                      ? { custom: value.custom.trim() }
                      : {}),
                  };
                }),
              },
            };
    await client.answer(request.eventId, outcome);
  } catch (cause) {
    if (alive) error.value = failure(cause);
  } finally {
    if (alive) answering.value = "";
  }
}

watch([prompt, () => Boolean(session.value)], async () => {
  await nextTick();
  resizePrompt();
});
watch(
  () => authState.user?.id,
  () => {
    void disconnect();
    hosts.value = [];
    selectedId.value = "";
    editing.value = false;
    connectionActions.value = false;
    scanning.value = false;
    cancelApproval();
    saving.value = false;
    form.launchUrl = "";
    form.password = "";
  },
);
watch(
  [
    () => entries.value.length,
    () => session.value?.draft,
    () => session.value?.reasoning,
  ],
  async () => {
    const element = messagesElement.value;
    const nearEnd =
      !element ||
      element.scrollHeight - element.scrollTop - element.clientHeight < 180;
    await nextTick();
    if (nearEnd) scrollToEnd();
  },
);
onMounted(() => {
  void loadHosts();
  window.addEventListener("resize", resizePrompt);
});
onBeforeUnmount(() => {
  alive = false;
  window.removeEventListener("resize", resizePrompt);
  cancelApproval();
  scanning.value = false;
  form.launchUrl = "";
  form.password = "";
  void disconnect();
});
</script>

<template>
  <div
    class="page dsh-page"
    :class="{ 'conversation-open': session && !mobileList }"
  >
    <header class="page-heading host-heading">
      <div class="host-symbol"><Monitor :size="24" /></div>
      <div class="host-heading-copy">
        <h1>远程主机</h1>
        <p>在电脑上运行任务，在这里继续对话。</p>
      </div>
      <button
        v-if="hosts.length"
        class="btn"
        aria-label="管理已保存的主机"
        aria-controls="dsh-host-manager"
        :aria-expanded="managing"
        @click="managing = !managing"
      >
        <Settings2 :size="16" /><span>管理</span>
      </button>
      <button class="btn host-scan-action" @click="openScanner()">
        <ScanLine :size="17" /><span>扫一扫</span>
      </button>
    </header>

    <div v-if="error || update.error" class="dsh-error" role="alert">
      <span>{{ error || update.error }}</span
      ><button
        class="btn icon"
        aria-label="关闭提示"
        @click="
          error = '';
          update = { ...update, error: '' };
        "
      >
        <X :size="15" />
      </button>
    </div>
    <section
      v-if="managing && hosts.length"
      id="dsh-host-manager"
      class="host-manager"
      aria-label="已保存的主机"
    >
      <article
        v-for="host in hosts"
        :key="host.id"
        class="host-card"
        :class="{ selected: host.id === selectedId }"
      >
        <button class="host-card-main" @click="connectHost(host)">
          <Monitor :size="21" /><span
            ><strong>{{ host.name }}</strong
            ><small>{{ host.baseUrl }}</small></span
          ><Check v-if="host.id === selectedId" :size="17" />
        </button>
        <div class="host-card-actions">
          <button class="btn small" @click="openForm(host)">重新登录</button
          ><button
            class="btn icon"
            :aria-label="`移除${host.name}`"
            @click="removing = host"
          >
            <Trash2 :size="15" />
          </button>
        </div>
      </article>
      <button
        type="button"
        class="host-attribution-link"
        @click="openAttribution"
      >
        功能说明与致谢
      </button>
    </section>

    <section v-if="!hosts.length" class="dsh-empty panel">
      <div class="empty-orbit"><Monitor :size="34" /></div>
      <h3>{{ loading ? "正在读取主机…" : "连接你的第一台主机" }}</h3>
      <p>
        让电脑处理文件、运行命令与使用工具，<br />手机和桌面应用都能接着聊。
      </p>
      <div v-if="!loading" class="connection-guide">
        <h4>使用提示</h4>
        <ol class="connection-steps">
          <li>
            <strong>电脑上安装 DeepSeek Harness</strong>
            <p>完成模型配置，确认可以正常对话。</p>
          </li>
          <li>
            <strong>安装远程连接插件</strong>
            <p>
              在 DeepSeek Harness 中安装
              <code>dsh-mobile-harness</code>，退出并重新启动 Harness。
            </p>
          </li>
          <li>
            <strong>打开电脑端「远程」页面</strong>
            <p>开启「远程访问」，选择手机可访问的网络入口，显示连接二维码。</p>
          </li>
          <li>
            <strong>在这里点击「扫一扫」</strong>
            <p>
              扫描电脑二维码，按提示输入访问密码，或在电脑端核对配对码并批准。
            </p>
          </li>
          <li>
            <strong>连接后保持电脑在线</strong>
            <p>
              同一 Wi-Fi 可使用局域网；跨网络可让两端加入同一 Tailscale
              网络，再选择对应入口。
            </p>
          </li>
        </ol>
        <p v-if="!native" class="browser-connection-note">
          网页版会打开 DSH 网页；Android 和桌面应用可在应用内连接。
        </p>
      </div>
      <p class="empty-caption">
        <ShieldCheck :size="14" aria-hidden="true" />
        <span>模型与 API Key 留在电脑上，樱绊 不代转主机连接。</span>
      </p>
      <button
        type="button"
        class="host-attribution-link"
        @click="openAttribution"
      >
        功能说明与致谢
      </button>
    </section>

    <section v-else class="remote-workspace panel">
      <header class="connection-bar">
        <Monitor :size="18" /><label class="host-select"
          ><span class="sr-only">切换主机</span
          ><select
            :value="selectedId"
            @change="
              connectHost(
                hosts.find(
                  (host) =>
                    host.id === ($event.target as HTMLSelectElement).value,
                )!,
              )
            "
          >
            <option v-if="!selectedHost" value="">选择主机</option>
            <option v-for="host in hosts" :key="host.id" :value="host.id">
              {{ host.name }}
            </option></select
          ><ChevronDown :size="14"
        /></label>
        <span class="connection-status" :class="{ online: connected }"
          ><LoaderCircle
            v-if="connecting || update.connection === 'reconnecting'"
            :size="12"
            class="spin"
          /><Circle v-else :size="8" fill="currentColor" />{{ status }}</span
        >
        <div class="bar-actions">
          <a
            v-if="selectedHost"
            class="btn icon"
            :href="selectedHost.baseUrl"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="打开主机 DSH 网页"
            ><ArrowUpRight :size="16" /></a
          ><button
            v-if="selectedHost && native"
            class="btn icon"
            :disabled="connecting"
            aria-label="重新连接"
            @click="connectHost(selectedHost)"
          >
            <RefreshCw :size="16" /></button
          ><button
            v-if="connected"
            class="btn icon"
            aria-label="断开连接"
            @click="disconnect()"
          >
            <Unplug :size="16" />
          </button>
        </div>
      </header>
      <div
        class="workspace-body"
        :class="{ 'mobile-conversation': !mobileList && session }"
      >
        <aside class="remote-sessions">
          <header>
            <h3>会话</h3>
            <button
              class="btn icon"
              :disabled="!connected || refreshing"
              aria-label="刷新会话"
              @click="refreshSessions()"
            >
              <RefreshCw :size="15" :class="{ spin: refreshing }" /></button
            ><button
              class="btn icon"
              :disabled="!connected"
              aria-label="新建会话"
              @click="
                cwd = '';
                createDialog = true;
              "
            >
              <Plus :size="18" />
            </button>
          </header>
          <div class="session-list">
            <button
              v-for="item in sessions"
              :key="item.sessionId"
              class="session-item"
              :class="{ active: item.sessionId === session?.sessionId }"
              @click="openSession(item.sessionId)"
            >
              <MessageSquare :size="17" /><span
                ><strong>{{ item.title }}</strong
                ><small>{{ item.cwd || "默认工作目录" }}</small></span
              ><span
                v-if="item.running"
                class="running-dot"
                aria-label="正在执行"
              />
            </button>
            <div v-if="!sessions.length" class="session-placeholder">
              <MessageSquare :size="24" />
              <p>{{ connected ? "从一个新会话开始" : "连接后查看主机会话" }}</p>
              <button
                v-if="connected"
                class="btn small"
                @click="
                  cwd = '';
                  createDialog = true;
                "
              >
                新建会话
              </button>
            </div>
          </div>
        </aside>
        <main class="remote-conversation">
          <template v-if="session">
            <header class="conversation-header">
              <button
                class="btn icon mobile-back"
                aria-label="返回会话列表"
                @click="mobileList = true"
              >
                <ArrowLeft :size="17" />
              </button>
              <div>
                <h3>{{ session.title }}</h3>
                <span class="conversation-meta"
                  ><i
                    class="conversation-status-dot"
                    :class="{ online: connected, busy: session.running }"
                    aria-hidden="true"
                  /><span class="compact-host-name"
                    >{{ selectedHost?.name
                    }}<span aria-hidden="true"> · </span></span
                  >{{
                    !connected
                      ? status
                      : !session.synced
                        ? "正在同步会话…"
                        : session.running
                          ? "助手正在处理"
                          : "已连接"
                  }}</span
                >
              </div>
              <button
                v-if="session.running"
                class="btn small"
                :disabled="stopping || !connected"
                @click="stop()"
              >
                <Square :size="12" />{{ stopping ? "中断中…" : "中断" }}
              </button>
              <button
                class="btn icon mobile-connection-actions"
                aria-label="主机连接选项"
                @click="connectionActions = true"
              >
                <MoreHorizontal :size="20" />
              </button>
            </header>
            <div
              ref="messagesElement"
              class="remote-messages"
              aria-label="主机会话记录"
            >
              <button
                v-if="session.hasMore"
                class="history-button"
                :disabled="historyLoading || !session.synced"
                @click="loadHistory()"
              >
                {{ historyLoading ? "读取中…" : "查看更早的消息" }}
              </button>
              <div v-if="empty" class="conversation-empty">
                <span class="empty-star">✦</span>
                <h3>
                  {{ session.synced ? "想一起做点什么？" : "正在读取会话" }}
                </h3>
                <p>向电脑上的助手发送一条消息。</p>
              </div>
              <template v-for="event in entries" :key="event.seq">
                <details v-if="event.type === 'tool/call'" class="remote-tool">
                  <summary>
                    <span class="tool-indicator">✧</span
                    ><strong>{{ event.data.name || "工具调用" }}</strong
                    ><small>{{ toolState(event) }}</small
                    ><ChevronDown :size="14" />
                  </summary>
                  <div>
                    <span class="tool-label">参数</span>
                    <pre>{{ event.data.arguments }}</pre>
                    <template v-if="toolText(event)"
                      ><span class="tool-label">结果</span>
                      <pre>{{ toolText(event) }}</pre>
                    </template>
                  </div>
                </details>
                <p
                  v-else-if="event.type === 'turn/end' && endedReason(event)"
                  class="turn-note"
                >
                  {{ endedReason(event) }}
                </p>
                <article
                  v-else-if="
                    event.type !== 'turn/end' &&
                    (message(event) || reasoning(event))
                  "
                  class="remote-message"
                  :class="{ 'from-user': event.type === 'user/message' }"
                >
                  <span v-if="event.type === 'user/message'" class="sr-only"
                    >你</span
                  >
                  <span v-else class="message-role"
                    ><Sparkles :size="13" aria-hidden="true" />电脑助手</span
                  >
                  <details v-if="reasoning(event)" class="remote-reasoning">
                    <summary>思考过程</summary>
                    <p>{{ reasoning(event) }}</p>
                  </details>
                  <div v-if="message(event)" class="message-text">
                    {{ message(event) }}
                  </div>
                </article>
              </template>
              <article
                v-if="session.draft || session.reasoning"
                class="remote-message"
              >
                <span class="message-role live-role"
                  ><Sparkles :size="13" aria-hidden="true" />电脑助手<span
                    class="live-indicator"
                    aria-label="正在输出"
                /></span>
                <details v-if="session.reasoning" class="remote-reasoning">
                  <summary>思考过程</summary>
                  <p>{{ session.reasoning }}</p>
                </details>
                <div class="message-text live-text">{{ session.draft }}</div>
              </article>
            </div>
            <div v-if="session.requests.length" class="request-stack">
              <article
                v-for="request in session.requests"
                :key="request.eventId"
                class="approval-card"
              >
                <div class="approval-heading">
                  <span class="approval-icon">?</span>
                  <div>
                    <strong>{{
                      request.kind === "approval"
                        ? "需要你的确认"
                        : "助手有一个问题"
                    }}</strong
                    ><small>{{ request.toolName || "主机请求" }}</small>
                  </div>
                </div>
                <p v-if="request.reason" class="approval-reason">
                  {{ request.reason }}
                </p>
                <fieldset
                  v-for="question in request.questions"
                  :key="question.id"
                  class="remote-question"
                >
                  <legend>{{ question.question }}</legend>
                  <details v-if="question.detail">
                    <summary>查看详情</summary>
                    <pre>{{ question.detail }}</pre>
                  </details>
                  <div class="question-options">
                    <button
                      v-for="option in question.options"
                      :key="option.label"
                      class="question-option"
                      :class="{
                        chosen: questionAnswer(
                          request,
                          question.id,
                        ).selected.includes(option.label),
                      }"
                      :disabled="Boolean(answering)"
                      @click="
                        toggleAnswer(
                          request,
                          question.id,
                          option.label,
                          question.multiSelect,
                        )
                      "
                    >
                      <Check
                        v-if="
                          questionAnswer(
                            request,
                            question.id,
                          ).selected.includes(option.label)
                        "
                        :size="14"
                      /><span
                        >{{ option.label
                        }}<small v-if="option.description">{{
                          option.description
                        }}</small></span
                      >
                    </button>
                  </div>
                  <input
                    v-model="questionAnswer(request, question.id).custom"
                    class="text-input"
                    placeholder="或输入你的回答"
                    :aria-label="`回答：${question.question}`"
                    :disabled="Boolean(answering)"
                  />
                </fieldset>
                <div class="approval-actions">
                  <button
                    class="btn small"
                    :disabled="
                      Boolean(answering) || !session.synced || !connected
                    "
                    @click="answerRequest(request, false)"
                  >
                    拒绝</button
                  ><button
                    class="btn primary small"
                    :disabled="
                      Boolean(answering) || !session.synced || !connected
                    "
                    @click="answerRequest(request, true)"
                  >
                    <LoaderCircle
                      v-if="answering === request.eventId"
                      :size="14"
                      class="spin"
                    />{{
                      request.kind === "approval" ? "仅允许这一次" : "提交回答"
                    }}
                  </button>
                </div>
              </article>
            </div>
            <p v-if="session.running" class="composer-queue-note">
              可以继续补充，消息将加入当前会话队列
            </p>
            <form class="remote-composer" @submit.prevent="send()">
              <textarea
                ref="promptElement"
                v-model="prompt"
                rows="1"
                aria-label="发送给主机的消息"
                placeholder="给电脑助手发消息…"
                :disabled="!connected || !session.synced"
                @keydown="promptKeydown"
              />
              <button
                class="btn primary icon"
                type="submit"
                aria-label="发送消息"
                :disabled="!canSend"
              >
                <LoaderCircle v-if="sending" :size="17" class="spin" /><Send
                  v-else
                  :size="17"
                />
              </button>
            </form>
          </template>
          <div v-else class="workspace-placeholder">
            <div class="empty-orbit"><Monitor :size="30" /></div>
            <h3>{{ connected ? "你的电脑，已经就位" : "连接工作空间" }}</h3>
            <p>
              {{
                connected
                  ? "选择一个会话，或开启新的任务。"
                  : "选择主机，继续你的对话与任务。"
              }}
            </p>
            <button
              v-if="native && selectedHost && !connected"
              class="btn"
              :disabled="connecting"
              @click="connectHost(selectedHost)"
            >
              <LoaderCircle
                v-if="connecting"
                :size="16"
                class="spin"
              />连接主机</button
            ><a
              v-else-if="selectedHost && !native"
              class="btn"
              :href="selectedHost.baseUrl"
              target="_blank"
              rel="noopener noreferrer"
              >打开 DSH 网页<ArrowUpRight :size="15"
            /></a>
          </div>
        </main>
      </div>
    </section>

    <AppDialog
      v-if="connectionActions && selectedHost"
      title="主机连接"
      compact
      @close="connectionActions = false"
    >
      <div class="connection-actions-summary">
        <div class="host-symbol"><Monitor :size="24" /></div>
        <span
          ><strong>{{ selectedHost.name }}</strong
          ><small>{{ status }}</small></span
        >
      </div>
      <div class="connection-actions-list">
        <a
          class="connection-action-row"
          :href="selectedHost.baseUrl"
          target="_blank"
          rel="noopener noreferrer"
          @click="connectionActions = false"
          ><ArrowUpRight :size="18" /><span>打开电脑端网页</span></a
        >
        <button
          v-if="native"
          class="connection-action-row"
          :disabled="connecting"
          @click="
            connectionActions = false;
            connectHost(selectedHost);
          "
        >
          <RefreshCw :size="18" /><span>重新连接</span>
        </button>
        <button
          v-if="connected"
          class="connection-action-row disconnect-action"
          @click="
            connectionActions = false;
            disconnect();
          "
        >
          <Unplug :size="18" /><span>断开连接</span>
        </button>
      </div>
      <button
        type="button"
        class="host-attribution-link"
        @click="openAttribution"
      >
        功能说明与致谢
      </button>
    </AppDialog>
    <QrScannerDialog
      :open="scanning"
      :preview="preview"
      @scan="scannedHost"
      @close="scanning = false"
      @manual="manualConnection"
    />
    <AppDialog
      v-if="editing"
      :title="
        native ? (form.id ? '重新登录主机' : '添加主机') : '打开 DSH 网页'
      "
      :dismissible="!saving"
      compact
      @close="closeForm()"
    >
      <div
        v-if="gatewayPending"
        class="gateway-approval"
        role="status"
        aria-live="polite"
      >
        <div class="gateway-approval-symbol"><Monitor :size="28" /></div>
        <h3>请在电脑上批准连接</h3>
        <p>打开 DeepSeek Harness 的「远程」页面，核对配对码后允许此设备。</p>
        <strong class="gateway-pair-code" aria-label="配对码">{{
          gatewayPending.pairCode
        }}</strong>
        <small>批准后会自动连接，请保持此页面打开。</small>
        <span><LoaderCircle :size="14" class="spin" />等待电脑确认…</span>
      </div>
      <form v-else class="host-form" @submit.prevent="saveHost()">
        <p class="form-intro">
          {{
            form.fromScan
              ? "已识别电脑，确认后即可连接。"
              : "扫描电脑「远程」页面的二维码，或粘贴完整连接地址。"
          }}
          <span v-if="!native">网页版将在新窗口打开 DSH 网页。</span>
        </p>
        <div v-if="scannedAddress" class="scanned-host">
          <Monitor :size="19" /><span
            ><strong>{{ form.name.trim() || "我的电脑" }}</strong
            ><small>{{ scannedAddress }}</small></span
          ><Check :size="17" />
        </div>
        <button
          type="button"
          class="host-rescan"
          :disabled="saving"
          @click="rescanHost()"
        >
          <ScanLine :size="16" />重新扫描二维码
        </button>
        <label v-if="native && !form.fromScan" class="field"
          >主机名称<input
            v-model="form.name"
            maxlength="80"
            placeholder="我的电脑（可选）"
            autocomplete="off"
            :disabled="saving" /></label
        ><label v-if="!form.fromScan" class="field"
          >DSH 启动地址<input
            v-model="form.launchUrl"
            type="password"
            placeholder="粘贴电脑端显示的完整连接地址"
            autocomplete="off"
            spellcheck="false"
            :disabled="saving" /></label
        ><small v-if="!form.fromScan" class="field-hint"
          >扫描后会自动填写。手动粘贴时保留端口和完整参数；127.0.0.1
          指向手机本身。</small
        >
        <label v-if="native && usesGateway" class="field"
          >访问密码（如已设置）<input
            v-model="form.password"
            type="password"
            placeholder="电脑「远程」页面中设置的密码"
            autocomplete="off"
            :disabled="saving"
            maxlength="512"
        /></label>
        <div
          v-if="!form.fromScan"
          class="host-network-guide"
          aria-label="连接提示"
        >
          <p>
            <strong>同一 Wi-Fi</strong>
            <span>使用电脑的局域网地址，如 <code>192.168.1.10</code>。</span>
          </p>
          <p>
            <strong>不同网络</strong>
            <span>
              两端先加入同一 Tailscale 网络，再使用电脑的
              <code>100.x.x.x</code> 地址。
            </span>
          </p>
          <p>连接期间请保持电脑与 DSH 在线。</p>
        </div>
        <details v-if="native" :open="form.advanced">
          <summary>高级设置</summary>
          <label class="field"
            >原始 Host（可选）<input
              v-model="form.hostHeader"
              placeholder="例如：127.0.0.1:3080"
              autocomplete="off"
              :disabled="saving" /></label
          ><small class="field-hint"
            >通过隧道连接时，填写 DSH 信任的原始主机与端口。</small
          >
        </details>
        <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
        <p class="credential-note">
          {{
            native
              ? "登录凭据加密保存在本机，模型与 API Key 留在电脑上。"
              : "启动地址仅用于打开网页，不会保存到主机列表。"
          }}
        </p>
      </form>
      <template #footer
        ><button class="btn" :disabled="saving" @click="closeForm()">
          取消</button
        ><button
          v-if="native && !gatewayPending"
          class="btn primary"
          :disabled="saving || preview"
          @click="saveHost()"
        >
          <LoaderCircle v-if="saving" :size="16" class="spin" />{{
            saving ? "正在登录…" : "登录并连接"
          }}</button
        ><a
          v-else-if="!native && officialUrl"
          class="btn primary"
          :href="officialUrl"
          target="_blank"
          rel="noopener noreferrer"
          >打开 DSH 网页<ArrowUpRight :size="15" /></a
        ><button v-else-if="!native" class="btn primary" disabled>
          打开 DSH 网页
        </button></template
      >
    </AppDialog>
    <AppDialog
      v-if="createDialog"
      title="新建会话"
      :dismissible="!creating"
      compact
      @close="createDialog = false"
      ><form class="host-form" @submit.prevent="newSession()">
        <p class="form-intro">为这次任务选择电脑上的工作目录。</p>
        <label class="field"
          >工作目录（可选）
          <div class="input-with-icon">
            <FolderOpen :size="16" /><input
              v-model="cwd"
              placeholder="留空使用主机默认目录"
              :disabled="creating"
            /></div
        ></label>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      </form>
      <template #footer
        ><button class="btn" :disabled="creating" @click="createDialog = false">
          取消</button
        ><button class="btn primary" :disabled="creating" @click="newSession()">
          <LoaderCircle v-if="creating" :size="15" class="spin" />创建会话
        </button></template
      ></AppDialog
    >
    <AppDialog
      v-if="removing"
      title="移除这台主机？"
      :dismissible="!deleting"
      compact
      @close="removing = undefined"
      ><p>
        将移除「{{ removing.name }}」在本机的连接设置与登录凭据。电脑上的 DSH
        和会话会保留。
      </p>
      <template #footer
        ><button class="btn" :disabled="deleting" @click="removing = undefined">
          取消</button
        ><button class="btn danger" :disabled="deleting" @click="removeHost()">
          {{ deleting ? "移除中…" : "移除主机" }}
        </button></template
      ></AppDialog
    >
    <DshAttributionDialog
      v-if="attributionOpen"
      @close="attributionOpen = false"
    />
  </div>
</template>

<style scoped>
.dsh-page {
  display: flex;
  flex-direction: column;
  width: min(1180px, 100%);
  height: 100%;
  min-height: 520px;
  padding-bottom: 20px;
}
.host-heading {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-shrink: 0;
  padding: 0;
  margin-bottom: 18px;
}
.host-attribution-link {
  display: inline-flex;
  justify-self: start;
  grid-column: 1 / -1;
  align-items: center;
  min-height: 32px;
  margin-top: 8px;
  padding: 2px 0;
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: calc(12px * var(--ui-font-scale, 1));
  cursor: pointer;
}
.host-attribution-link:hover {
  text-decoration: underline;
}
.host-attribution-link:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.host-symbol {
  width: 52px;
  height: 52px;
  flex-shrink: 0;
  border-radius: 18px;
  display: grid;
  place-items: center;
  background: var(--soft);
  color: var(--accent);
}
.host-heading-copy {
  flex: 1;
  min-width: 0;
}
.host-heading h1 {
  font-size: 24px;
  margin: 0 0 5px;
  font-weight: 650;
  letter-spacing: -0.03em;
}
.host-heading p {
  color: var(--muted);
  font-size: 13px;
  margin: 0;
  line-height: 1.7;
}
.host-heading .btn {
  flex-shrink: 0;
}
.host-heading .host-scan-action {
  min-height: 40px;
  gap: 7px;
  padding: 8px 14px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--soft) 60%, var(--panel));
  border-color: color-mix(in srgb, var(--accent) 16%, var(--line));
  color: var(--accent);
  box-shadow: none;
}
.host-heading .host-scan-action:hover {
  background: var(--soft);
  border-color: color-mix(in srgb, var(--accent) 40%, var(--line));
}
.dsh-error {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
  padding: 9px 14px;
  border: 1px solid color-mix(in srgb, var(--danger) 25%, var(--line));
  background: color-mix(in srgb, var(--danger) 5%, var(--panel));
  border-radius: 14px;
  color: var(--danger);
  font-size: 13px;
  flex-shrink: 0;
}
.dsh-error span {
  flex: 1;
}
.host-manager {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 12px;
  margin-bottom: 18px;
  flex-shrink: 0;
  max-height: 190px;
  overflow: auto;
}
.host-card {
  min-width: 0;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 18px;
  padding: 14px;
}
.host-card.selected {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--line));
}
.host-card-main {
  display: flex;
  align-items: center;
  width: 100%;
  gap: 12px;
  border: 0;
  background: none;
  color: var(--ink);
  text-align: left;
  padding: 0;
  cursor: pointer;
}
.host-card-main > span {
  flex: 1;
  min-width: 0;
}
.host-card-main strong,
.host-card-main small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.host-card-main strong {
  font-size: 13px;
  font-weight: 600;
}
.host-card-main small {
  color: var(--muted);
  font-size: 11px;
  margin-top: 4px;
}
.host-card-actions {
  margin-top: 15px;
  display: flex;
  justify-content: space-between;
}
.dsh-empty {
  min-height: 390px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 36px 20px;
  flex-shrink: 0;
}
.empty-orbit {
  display: grid;
  place-items: center;
  width: 86px;
  height: 86px;
  border-radius: 28px;
  color: var(--accent);
  background: var(--soft);
  margin-bottom: 12px;
}
.dsh-empty h3,
.workspace-placeholder h3 {
  font-size: 19px;
  font-weight: 600;
  letter-spacing: -0.02em;
  margin: 14px 0 10px;
}
.dsh-empty > p:not(.empty-caption),
.workspace-placeholder p {
  font-size: 13px;
  line-height: 1.9;
  color: var(--muted);
  margin: 0 0 24px;
}
.connection-guide {
  width: min(100%, 480px);
  padding: 20px 22px;
  border: 1px solid var(--line);
  border-radius: 20px;
  background: color-mix(in srgb, var(--soft) 55%, var(--panel));
  text-align: left;
}
.connection-guide h4 {
  margin: 0 0 16px;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink);
}
.connection-steps {
  display: grid;
  gap: 15px;
  margin: 0;
  padding-left: 20px;
}
.connection-steps li {
  padding-left: 5px;
  font-size: 12px;
}
.connection-steps li::marker {
  color: var(--accent);
  font-weight: 600;
}
.connection-steps strong {
  color: var(--ink);
  font-weight: 550;
}
.connection-steps p,
.browser-connection-note {
  margin: 5px 0 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.8;
}
.connection-guide code,
.host-form code {
  font-size: 0.95em;
  overflow-wrap: anywhere;
}
.browser-connection-note {
  margin-top: 16px;
  padding-top: 13px;
  border-top: 1px solid var(--line);
  font-size: 11px;
}
.dsh-empty .empty-caption {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  gap: 6px;
  max-width: 480px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.8;
  margin: 20px 0 0;
}
.empty-caption svg {
  flex-shrink: 0;
  margin-top: 3px;
}
.remote-workspace {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  padding: 0;
  overflow: hidden;
}
.connection-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 64px;
  border-bottom: 1px solid var(--line);
  padding: 12px 20px;
  flex-shrink: 0;
}
.host-select {
  display: flex;
  align-items: center;
  min-width: 0;
  max-width: 220px;
}
.host-select select {
  border: 0;
  background: transparent;
  font-weight: 600;
  padding: 7px 10px 7px 0;
  appearance: none;
  color: var(--ink);
  min-width: 0;
  cursor: pointer;
  width: 100%;
}
.connection-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--muted);
  font-size: 11px;
  padding: 5px 9px;
  border-radius: 20px;
  background: var(--bg);
  white-space: nowrap;
}
.connection-status.online {
  color: #438469;
  background: color-mix(in srgb, #438469 9%, var(--panel));
}
.bar-actions {
  display: flex;
  gap: 5px;
  margin-left: auto;
}
.workspace-body {
  display: grid;
  grid-template-columns: 248px minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  flex: 1;
  min-height: 0;
}
.remote-sessions {
  border-right: 1px solid var(--line);
  background: color-mix(in srgb, var(--bg) 40%, var(--panel));
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.remote-sessions > header {
  display: flex;
  align-items: center;
  padding: 15px 12px 10px 20px;
  gap: 4px;
}
.remote-sessions h3 {
  flex: 1;
  font-size: 12px;
  color: var(--muted);
  margin: 0;
  font-weight: 500;
}
.session-list {
  overflow: auto;
  padding: 4px 9px 16px;
}
.session-item {
  display: flex;
  gap: 10px;
  align-items: center;
  border: 0;
  border-radius: 13px;
  background: transparent;
  padding: 13px 11px;
  width: 100%;
  text-align: left;
  cursor: pointer;
  color: var(--muted);
  margin: 3px 0;
}
.session-item:hover {
  background: var(--surface-hover);
}
.session-item.active {
  background: var(--soft);
  color: var(--accent);
}
.session-item > span {
  min-width: 0;
  flex: 1;
}
.session-item strong {
  display: block;
  font-size: 12px;
  font-weight: 550;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.session-item small {
  display: block;
  color: var(--muted);
  margin-top: 5px;
  font-size: 10px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.session-item .running-dot {
  flex: 0 0 6px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #438469;
}
.session-placeholder {
  display: flex;
  align-items: center;
  flex-direction: column;
  padding: 44px 10px;
  color: var(--muted);
  font-size: 12px;
  text-align: center;
  gap: 5px;
}
.remote-conversation {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-width: 0;
  min-height: 0;
  background: color-mix(in srgb, var(--panel) 97%, var(--soft));
}
.workspace-placeholder {
  margin: auto;
  padding: 38px 20px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.conversation-header {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 72px;
  padding: 14px 24px;
  flex-shrink: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--line) 65%, transparent);
}
.conversation-header > div {
  flex: 1;
  min-width: 0;
}
.conversation-header h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.conversation-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  font-size: 10px;
  color: var(--muted);
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.conversation-status-dot {
  flex: 0 0 5px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--muted);
}
.conversation-status-dot.online {
  background: #438469;
}
.conversation-status-dot.busy {
  background: var(--accent);
}
.mobile-back,
.mobile-connection-actions,
.compact-host-name {
  display: none;
}
.remote-messages {
  flex: 1;
  overflow: auto;
  padding: 24px 32px 12px;
  min-height: 72px;
  scroll-behavior: smooth;
}
.conversation-empty {
  text-align: center;
  color: var(--muted);
  padding: 70px 10px 40px;
}
.empty-star {
  font-size: 32px;
  color: var(--accent);
}
.conversation-empty h3 {
  color: var(--ink);
  font-size: 19px;
  font-weight: 500;
  margin: 16px 0 10px;
}
.conversation-empty p {
  font-size: 12px;
}
.remote-message {
  position: relative;
  max-width: 720px;
  margin: 0 auto 26px;
  font-size: calc(14px * var(--ui-font-scale, 1));
  line-height: 1.8;
}
.message-role {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  font-weight: 500;
  color: var(--muted);
  margin-bottom: 9px;
}
.message-role > svg {
  color: var(--accent);
}
.live-indicator {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--accent);
}
.message-text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.from-user .message-text {
  padding: 11px 15px;
  border-radius: 18px 18px 5px 18px;
  background: color-mix(in srgb, var(--accent) 8%, var(--panel));
  color: var(--ink);
  width: fit-content;
  max-width: 86%;
  margin-left: auto;
}
.remote-reasoning {
  color: var(--muted);
  font-size: 12px;
  margin-bottom: 12px;
}
.remote-reasoning summary {
  cursor: pointer;
  font-size: 11px;
}
.remote-reasoning p {
  white-space: pre-wrap;
  border-left: 2px solid var(--line);
  padding-left: 13px;
}
.remote-tool {
  max-width: 720px;
  margin: 0 auto 18px;
  background: color-mix(in srgb, var(--bg) 65%, var(--panel));
  border: 1px solid var(--line);
  border-radius: 13px;
  overflow: hidden;
}
.remote-tool summary {
  display: flex;
  align-items: center;
  list-style: none;
  cursor: pointer;
  padding: 10px 12px;
  gap: 8px;
}
.remote-tool summary::-webkit-details-marker {
  display: none;
}
.tool-indicator {
  color: var(--accent);
  font-size: 18px;
}
.remote-tool strong {
  font-size: 11px;
  font-weight: 550;
  overflow-wrap: anywhere;
}
.remote-tool small {
  margin-left: auto;
  color: var(--muted);
  font-size: 10px;
  flex-shrink: 0;
}
.remote-tool > div {
  padding: 2px 14px 14px;
}
.tool-label {
  color: var(--muted);
  font-size: 10px;
}
.remote-tool pre,
.remote-question pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 240px;
  overflow: auto;
  font-size: 11px;
  line-height: 1.65;
  margin: 6px 0 10px;
}
.turn-note {
  text-align: center;
  color: var(--muted);
  font-size: 11px;
}
.history-button {
  display: block;
  margin: 4px auto 15px;
  color: var(--muted);
  background: none;
  border: none;
  padding: 7px;
  font-size: 11px;
  cursor: pointer;
}
.request-stack {
  padding: 0 24px;
  max-height: 42%;
  overflow: auto;
}
.approval-card {
  padding: 15px 17px;
  border: 1px solid color-mix(in srgb, var(--accent) 25%, var(--line));
  border-radius: 16px;
  background: color-mix(in srgb, var(--soft) 35%, var(--panel));
  margin-bottom: 12px;
}
.approval-heading {
  display: flex;
  align-items: center;
  gap: 10px;
}
.approval-icon {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 10px;
  color: var(--accent);
  background: var(--soft);
  font-weight: 600;
}
.approval-heading strong {
  display: block;
  font-size: 12px;
  font-weight: 600;
}
.approval-heading small {
  display: block;
  font-size: 10px;
  margin-top: 3px;
  color: var(--muted);
}
.approval-reason {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 12px;
  line-height: 1.7;
}
.approval-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}
.remote-question {
  border: 0;
  margin: 15px 0 0;
  padding: 0;
  min-width: 0;
  font-size: 12px;
}
.remote-question legend {
  white-space: pre-wrap;
  line-height: 1.65;
  padding: 0;
}
.remote-question details {
  margin-top: 7px;
  color: var(--muted);
}
.remote-question input {
  width: 100%;
  margin-top: 9px;
}
.question-options {
  display: flex;
  gap: 7px;
  flex-wrap: wrap;
  margin-top: 9px;
}
.question-option {
  display: flex;
  gap: 6px;
  align-items: center;
  text-align: left;
  border: 1px solid var(--line);
  background: var(--panel);
  color: var(--ink);
  border-radius: 10px;
  padding: 8px 10px;
  cursor: pointer;
  font-size: 11px;
}
.question-option.chosen {
  border-color: var(--accent);
  background: var(--soft);
  color: var(--accent);
}
.question-option small {
  display: block;
  color: var(--muted);
  margin-top: 4px;
}
.remote-composer {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  flex-shrink: 0;
  margin: 10px 24px 18px;
  padding: 9px 10px 9px 16px;
  border: 1px solid var(--line);
  border-radius: 20px;
  background: var(--panel);
  box-shadow: 0 3px 14px color-mix(in srgb, var(--ink) 3%, transparent);
}
.remote-composer:focus-within {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--line));
}
.remote-composer textarea {
  display: block;
  flex: 1;
  min-width: 0;
  width: 100%;
  resize: none;
  padding: 8px 0;
  border: none;
  background: transparent;
  box-shadow: none;
  min-height: 40px;
  max-height: 144px;
  font-size: calc(14px * var(--ui-font-scale, 1));
  line-height: 1.7;
  outline: none;
}
.composer-queue-note {
  margin: 0 25px;
  color: var(--muted);
  font-size: 10px;
  line-height: 1.6;
}
.remote-composer .btn.primary {
  flex: 0 0 40px;
  width: 40px;
  height: 40px;
  min-height: 40px;
  border-radius: 13px;
  background: var(--accent);
  color: var(--on-accent);
  border-color: var(--accent);
}
.remote-composer .btn.primary:hover:not(:disabled) {
  background: var(--accent-hover);
  border-color: var(--accent-hover);
}
.remote-composer .btn.primary:disabled {
  background: var(--soft);
  color: var(--muted);
  border-color: transparent;
  opacity: 1;
}
.connection-actions-summary {
  display: flex;
  align-items: center;
  gap: 13px;
  margin: 5px 0 22px;
}
.connection-actions-summary > span {
  min-width: 0;
}
.connection-actions-summary strong,
.connection-actions-summary small {
  display: block;
  overflow-wrap: anywhere;
}
.connection-actions-summary strong {
  font-size: 15px;
  font-weight: 600;
}
.connection-actions-summary small {
  margin-top: 5px;
  font-size: 12px;
  color: var(--muted);
}
.connection-actions-list {
  display: grid;
  gap: 4px;
}
.connection-action-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 50px;
  padding: 10px 12px;
  border: 0;
  border-radius: 13px;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 13px;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
.connection-action-row:hover {
  background: var(--soft);
}
.connection-action-row > svg {
  color: var(--muted);
}
.connection-action-row.disconnect-action,
.connection-action-row.disconnect-action > svg {
  color: var(--danger);
}
.host-form {
  display: flex;
  flex-direction: column;
  gap: 17px;
}
.host-rescan {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 7px;
  padding: 8px 0;
  border: 0;
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.host-rescan:disabled {
  opacity: 0.5;
  cursor: default;
}
.scanned-host {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--soft);
  color: var(--accent);
}
.scanned-host > span {
  flex: 1;
  min-width: 0;
}
.scanned-host strong,
.scanned-host small {
  display: block;
  overflow-wrap: anywhere;
}
.scanned-host strong {
  color: var(--ink);
  font-size: 13px;
  font-weight: 550;
}
.scanned-host small {
  margin-top: 4px;
  color: var(--muted);
  font-size: 11px;
}
.gateway-approval {
  display: flex;
  align-items: center;
  flex-direction: column;
  gap: 14px;
  padding: 12px 0 20px;
  text-align: center;
}
.gateway-approval-symbol {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  border-radius: 22px;
  background: var(--soft);
  color: var(--accent);
}
.gateway-approval h3 {
  margin: 4px 0 0;
  font-size: 17px;
  font-weight: 600;
}
.gateway-approval p,
.gateway-approval small {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.8;
}
.gateway-pair-code {
  padding: 13px 18px 13px 24px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--soft);
  color: var(--ink);
  font-size: 30px;
  font-weight: 600;
  letter-spacing: 6px;
  font-variant-numeric: tabular-nums;
}
.gateway-approval > span {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--accent);
  font-size: 12px;
}
.host-form > label,
.host-form details label {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12px;
  color: var(--ink);
}
.host-form input {
  width: 100%;
  font-size: 12px;
}
.host-form .field input:focus {
  border-color: var(--accent);
}
.form-intro {
  margin: 0 0 3px;
  font-size: 12px;
  color: var(--muted);
  line-height: 1.8;
}
.field-hint {
  font-size: 11px;
  color: var(--muted);
  line-height: 1.8;
  margin-top: -9px;
}
.host-network-guide {
  display: grid;
  gap: 10px;
  padding: 14px;
  border-radius: 14px;
  background: var(--soft);
  color: var(--muted);
  font-size: 11px;
  line-height: 1.8;
}
.host-network-guide p {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin: 0;
}
.host-network-guide strong {
  flex-shrink: 0;
  color: var(--ink);
  font-size: 11px;
  font-weight: 550;
}
.host-network-guide p:last-child {
  padding-top: 9px;
  border-top: 1px solid var(--line);
}
.host-form details > summary {
  font-size: 11px;
  color: var(--muted);
  cursor: pointer;
  margin-bottom: 13px;
}
.host-form details .field-hint {
  display: block;
  margin-top: 7px;
}
.form-error {
  color: var(--danger);
  font-size: 12px;
  margin: 0;
}
.credential-note {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.8;
  margin: 0;
  padding-top: 2px;
}
.input-with-icon {
  display: flex;
  align-items: center;
  gap: 10px;
}
.spin {
  animation: dsh-spin 1s linear infinite;
}
@keyframes dsh-spin {
  to {
    transform: rotate(360deg);
  }
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  clip: rect(0, 0, 0, 0);
  overflow: hidden;
  white-space: nowrap;
}
@media (max-width: 820px) {
  .dsh-page {
    min-height: 480px;
    padding: 16px 12px;
  }
  .dsh-page.conversation-open {
    min-height: 0;
    padding: 0 0 6px;
  }
  .conversation-open .host-heading {
    display: none;
  }
  .conversation-open .connection-bar {
    display: none;
  }
  .conversation-open .remote-workspace {
    border: 0;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
  }
  .host-heading {
    flex-wrap: wrap;
    gap: 10px;
    padding-top: 0;
  }
  .host-symbol {
    width: 44px;
    height: 44px;
    border-radius: 15px;
  }
  .host-heading h1 {
    font-size: 21px;
  }
  .host-heading p {
    font-size: 11px;
  }
  .host-heading .btn {
    padding: 9px 12px;
    font-size: 11px;
  }
  .host-heading > .btn:not(.host-scan-action) span {
    display: none;
  }
  .dsh-empty {
    padding: 24px 16px;
  }
  .dsh-empty .empty-orbit {
    width: 72px;
    height: 72px;
    border-radius: 24px;
    margin-bottom: 4px;
  }
  .connection-guide {
    padding: 17px 16px;
    border-radius: 18px;
  }
  .connection-bar {
    min-height: 54px;
    padding: 10px 13px;
    gap: 7px;
  }
  .host-select {
    max-width: 145px;
  }
  .host-select select {
    font-size: 12px;
  }
  .connection-status {
    font-size: 9px;
    padding: 4px 7px;
  }
  .bar-actions {
    gap: 1px;
  }
  .bar-actions .btn {
    width: 30px;
    height: 30px;
  }
  .workspace-body {
    display: block;
    min-height: 0;
  }
  .remote-sessions {
    height: 100%;
    border-right: none;
  }
  .remote-conversation {
    display: none;
    height: 100%;
  }
  .mobile-conversation .remote-sessions {
    display: none;
  }
  .mobile-conversation .remote-conversation {
    display: flex;
  }
  .mobile-back,
  .mobile-connection-actions {
    display: inline-flex;
  }
  .compact-host-name {
    display: inline;
    max-width: 55%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .conversation-header {
    min-height: 68px;
    gap: 9px;
    padding: 10px 12px 11px;
  }
  .conversation-header h3 {
    font-size: calc(16px * var(--ui-font-scale, 1));
  }
  .conversation-header .btn.icon {
    flex: 0 0 40px;
    width: 40px;
    height: 40px;
    min-height: 40px;
    border-radius: 12px;
    color: var(--muted);
  }
  .conversation-header .mobile-back {
    color: var(--ink);
  }
  .conversation-meta {
    font-size: 11px;
    gap: 5px;
    margin-top: 5px;
  }
  .remote-messages {
    padding: 22px 18px 6px;
  }
  .remote-message {
    font-size: calc(14px * var(--ui-font-scale, 1));
    margin-bottom: 24px;
  }
  .remote-composer {
    margin: 8px 12px 10px;
    padding: 7px 8px 7px 14px;
    border-radius: 19px;
  }
  .remote-composer textarea {
    font-size: max(16px, calc(15px * var(--ui-font-scale, 1)));
    line-height: 1.5;
  }
  .composer-queue-note {
    margin-inline: 18px;
  }
  .request-stack {
    padding: 0 12px;
  }
  .approval-card {
    padding: 12px;
  }
}
@media (max-height: 560px) {
  /* Setup pages can scroll; open conversations keep their composer within
     the resized viewport and scroll only the message/approval regions. */
  .dsh-page {
    min-height: 620px;
  }
  .dsh-page.conversation-open {
    min-height: 0;
  }
  .remote-messages {
    min-height: 40px;
  }
  .remote-composer textarea {
    max-height: 80px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
  .remote-messages {
    scroll-behavior: auto;
  }
}
</style>
