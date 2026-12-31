<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch,
  type Component,
} from "vue";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  Code2,
  Database,
  FileCode2,
  FileJson,
  GitBranch,
  Globe,
  KeyRound,
  Library,
  LoaderCircle,
  MapPin,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  Radar,
  ScanText,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-vue-next";
import AppDialog from "../../components/AppDialog.vue";
import { authState } from "../../core/auth/session";
import {
  deleteMcpServer,
  listMcpServers,
  saveMcpServer,
  testMcpServer,
} from "../../core/agent/mcp";
import { MCP_CATALOG, type McpCatalogItem } from "../../core/agent/mcp-catalog";
import { parseMcpImport } from "../../core/agent/mcp-import";

type Server = Awaited<ReturnType<typeof listMcpServers>>[number];
type Tool = Awaited<ReturnType<typeof testMcpServer>>[number];
type ImportEntry = ReturnType<typeof parseMcpImport>["entries"][number] & {
  id: string;
  selected: boolean;
  status: "ready" | "saved" | "existing" | "failed";
  error: string;
};
const icons: Record<string, Component> = {
  Search,
  Globe,
  BookOpen,
  Code2,
  Database,
  MapPin,
  Sparkles,
  PlugZap,
  FileJson,
  search: Search,
  globe: Globe,
  book: BookOpen,
  code: Code2,
  database: Database,
  map: MapPin,
  sparkles: Sparkles,
  "scan-text": ScanText,
  radar: Radar,
  "book-open": BookOpen,
  library: Library,
  "file-code": FileCode2,
  "git-branch": GitBranch,
};
const iconFor = (icon: string) => icons[icon] ?? PlugZap;
const servers = ref<Server[]>([]);
const tab = ref<"discover" | "installed">("discover");
const query = ref("");
const category = ref("全部");
const categories = [
  "全部",
  ...new Set(MCP_CATALOG.map((item) => item.category)),
];
const loading = ref(false);
const loaded = ref(false);
const error = ref("");
const notice = ref("");
const editing = ref(false);
const saving = ref(false);
const selectedPreset = ref<McpCatalogItem>();
const credentialLabel = computed(
  () =>
    selectedPreset.value?.tokenLabel?.replace(/（选填）/g, "") || "访问凭据",
);
const formError = ref("");
const removing = ref<Server>();
const deleting = ref(false);
const busy = reactive<Record<string, boolean>>({});
const testState = reactive<
  Record<string, { loading: boolean; tools?: Tool[]; error?: string }>
>({});
const form = reactive({
  id: "",
  name: "",
  url: "",
  token: "",
  enabled: true,
  hasToken: false,
  clearToken: false,
});
const importing = ref(false);
const importText = ref("");
const importError = ref("");
const importWarnings = ref<string[]>([]);
const importEntries = ref<ImportEntry[]>([]);
const importingBusy = ref(false);
const readingFile = ref(false);
const importFile = ref<HTMLInputElement>();
const importPlaceholder =
  '{"mcpServers": {"服务名称": {"url": "https://example.com/mcp"}}}';
let importRevision = 0;
let alive = true;
let generation = 0;
let readGeneration = 0;
let readController: AbortController | undefined;
const operations = new Set<AbortController>();
const testControllers = new Map<string, AbortController>();

const filteredCatalog = computed(() =>
  MCP_CATALOG.filter(
    (item) =>
      (category.value === "全部" || category.value === item.category) &&
      (!query.value.trim() ||
        `${item.name} ${item.description} ${item.tags.join(" ")} ${item.category}`
          .toLowerCase()
          .includes(query.value.trim().toLowerCase())),
  ),
);
const filteredServers = computed(() =>
  servers.value.filter(
    (server) =>
      (!query.value.trim() ||
        `${server.name} ${displayUrl(server.url)}`
          .toLowerCase()
          .includes(query.value.trim().toLowerCase())) &&
      (category.value === "全部" ||
        catalogFor(server)?.category === category.value),
  ),
);
const pendingImports = computed(() =>
  importEntries.value.filter(
    (entry) =>
      entry.selected && entry.status !== "saved" && entry.status !== "existing",
  ),
);
const savedImports = computed(
  () => importEntries.value.filter((entry) => entry.status === "saved").length,
);
const existingImports = computed(
  () =>
    importEntries.value.filter((entry) => entry.status === "existing").length,
);

function capture() {
  return {
    generation,
    status: authState.status,
    id: authState.user?.id,
    token: authState.accessToken,
  };
}
type Scope = ReturnType<typeof capture>;
function current(scope: Scope) {
  return (
    alive &&
    scope.generation === generation &&
    scope.status === authState.status &&
    scope.id === authState.user?.id &&
    scope.token === authState.accessToken
  );
}
function failure(cause: unknown, fallback: string) {
  return cause instanceof Error ? cause.message : fallback;
}
function canonicalUrl(raw: string) {
  try {
    return new URL(raw.trim()).href.replace(/\/$/, "");
  } catch {
    return raw.trim();
  }
}
function serverAt(url: string) {
  return servers.value.find(
    (server) => canonicalUrl(server.url) === canonicalUrl(url),
  );
}
function catalogFor(server: Server) {
  return MCP_CATALOG.find(
    (item) => canonicalUrl(item.url) === canonicalUrl(server.url),
  );
}
function displayUrl(value: string) {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return "服务地址无效";
  }
}
function upsert(server: Server) {
  const index = servers.value.findIndex((item) => item.id === server.id);
  if (index >= 0) servers.value.splice(index, 1, server);
  else servers.value.push(server);
}
function invalidateRead() {
  readController?.abort();
  readGeneration++;
  loading.value = false;
}
async function loadServers() {
  readController?.abort();
  const controller = new AbortController();
  readController = controller;
  const scope = capture();
  const read = ++readGeneration;
  loading.value = true;
  error.value = "";
  try {
    const result = await listMcpServers(controller.signal);
    if (
      current(scope) &&
      read === readGeneration &&
      !controller.signal.aborted
    ) {
      servers.value = result;
      loaded.value = true;
    }
  } catch (cause) {
    if (current(scope) && read === readGeneration && !controller.signal.aborted)
      error.value = failure(cause, "工具服务读取失败，请稍后重试。");
  } finally {
    if (current(scope) && read === readGeneration) loading.value = false;
  }
}
function open(server?: Server, preset?: McpCatalogItem) {
  selectedPreset.value = preset;
  Object.assign(form, {
    id: server?.id || "",
    name: server?.name || preset?.name || "",
    url: server?.url || preset?.url || "",
    token: "",
    enabled: server?.enabled ?? true,
    hasToken: server?.hasToken ?? false,
    clearToken: false,
  });
  formError.value = "";
  editing.value = true;
}
function close() {
  if (saving.value) return;
  editing.value = false;
  selectedPreset.value = undefined;
  form.token = "";
  form.clearToken = false;
}
function openPreset(preset: McpCatalogItem) {
  open(serverAt(preset.url), preset);
}
async function save() {
  if (saving.value) return;
  formError.value = "";
  if (!loaded.value) {
    formError.value = "请先成功读取已有工具服务，再保存配置。";
    return;
  }
  if (!form.name.trim()) {
    formError.value = "请给工具服务取一个名字。";
    return;
  }
  try {
    const url = new URL(form.url.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.hash)
      throw new Error();
  } catch {
    formError.value = "请填写有效的 HTTPS 服务地址。";
    return;
  }
  if (
    selectedPreset.value?.needsToken &&
    !form.hasToken &&
    !form.token.trim()
  ) {
    formError.value = `请填写${selectedPreset.value.tokenLabel || "服务访问密钥"}。`;
    return;
  }
  const scope = capture();
  const controller = new AbortController();
  operations.add(controller);
  saving.value = true;
  const serverId = form.id || serverAt(form.url)?.id || crypto.randomUUID();
  try {
    const result = await saveMcpServer(
      {
        id: serverId,
        name: form.name.trim(),
        url: form.url.trim(),
        enabled: form.enabled,
        ...(form.clearToken
          ? { token: "" }
          : form.token.trim()
            ? { token: form.token.trim() }
            : {}),
      },
      controller.signal,
    );
    if (!current(scope) || controller.signal.aborted) return;
    invalidateRead();
    upsert(result);
    testControllers.get(serverId)?.abort();
    delete testState[serverId];
    form.token = "";
    editing.value = false;
    selectedPreset.value = undefined;
    notice.value = "工具已添加。请到伙伴设置中选择允许使用的工具服务。";
    tab.value = "installed";
    query.value = "";
    category.value = "全部";
    await loadServers();
  } catch (cause) {
    if (current(scope) && !controller.signal.aborted)
      formError.value = failure(cause, "工具服务保存失败，请重试。");
  } finally {
    operations.delete(controller);
    if (current(scope)) saving.value = false;
  }
}
async function toggle(server: Server) {
  if (busy[server.id]) return;
  invalidateRead();
  const scope = capture();
  const controller = new AbortController();
  operations.add(controller);
  busy[server.id] = true;
  try {
    const result = await saveMcpServer(
      {
        id: server.id,
        name: server.name,
        url: server.url,
        enabled: !server.enabled,
      },
      controller.signal,
    );
    if (!current(scope) || controller.signal.aborted) return;
    invalidateRead();
    upsert(result);
    notice.value = `${server.name}已${result.enabled ? "启用" : "停用"}。`;
  } catch (cause) {
    if (current(scope) && !controller.signal.aborted)
      error.value = failure(cause, "工具状态修改失败，请重试。");
  } finally {
    operations.delete(controller);
    if (current(scope)) delete busy[server.id];
  }
}
async function test(server: Server) {
  if (testState[server.id]?.loading) return;
  const scope = capture();
  const controller = new AbortController();
  testControllers.set(server.id, controller);
  testState[server.id] = { loading: true };
  try {
    const tools = await testMcpServer(server.id, controller.signal);
    if (current(scope) && !controller.signal.aborted)
      testState[server.id] = { loading: false, tools };
  } catch (cause) {
    if (current(scope) && !controller.signal.aborted)
      testState[server.id] = {
        loading: false,
        error: failure(cause, "连接失败，请检查服务地址与访问凭据。"),
      };
  } finally {
    if (testControllers.get(server.id) === controller)
      testControllers.delete(server.id);
  }
}
async function remove() {
  const server = removing.value;
  if (!server || deleting.value) return;
  const scope = capture();
  const controller = new AbortController();
  operations.add(controller);
  deleting.value = true;
  error.value = "";
  try {
    await deleteMcpServer(server.id, controller.signal);
    if (!current(scope) || controller.signal.aborted) return;
    invalidateRead();
    testControllers.get(server.id)?.abort();
    delete testState[server.id];
    servers.value = servers.value.filter((item) => item.id !== server.id);
    removing.value = undefined;
    notice.value = "工具服务已删除。";
    await loadServers();
  } catch (cause) {
    if (current(scope) && !controller.signal.aborted)
      error.value = failure(cause, "工具服务删除失败，请重试。");
  } finally {
    operations.delete(controller);
    if (current(scope)) deleting.value = false;
  }
}
function openImport() {
  importRevision++;
  importText.value = "";
  importError.value = "";
  importWarnings.value = [];
  importEntries.value = [];
  readingFile.value = false;
  importing.value = true;
}
function closeImport() {
  if (importingBusy.value) return;
  importRevision++;
  importing.value = false;
  readingFile.value = false;
  importText.value = "";
  for (const entry of importEntries.value) delete entry.token;
  importEntries.value = [];
}
function previewImport() {
  if (importingBusy.value) return;
  importError.value = "";
  try {
    const result = parseMcpImport(importText.value);
    importEntries.value = result.entries.map((entry) => ({
      ...entry,
      id: crypto.randomUUID(),
      selected: true,
      status: "ready",
      error: "",
    }));
    importWarnings.value = result.warnings;
    importText.value = "";
  } catch (cause) {
    importError.value = failure(cause, "配置无法读取，请检查 JSON 格式。");
  }
}
async function readImportFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  const scope = capture();
  const version = ++importRevision;
  readingFile.value = true;
  importError.value = "";
  try {
    if (file.size > 1024 * 1024) throw new Error("配置文件不能超过 1 MB。");
    const text = await file.text();
    if (!current(scope) || version !== importRevision || !importing.value)
      return;
    importText.value = text;
    previewImport();
  } catch (cause) {
    if (current(scope) && version === importRevision)
      importError.value = failure(cause, "配置文件读取失败。");
  } finally {
    if (current(scope) && version === importRevision) readingFile.value = false;
  }
}
async function commitImport() {
  if (importingBusy.value || !pendingImports.value.length) return;
  if (!loaded.value) {
    importError.value = "请先成功读取已有工具服务，再添加所选配置。";
    return;
  }
  invalidateRead();
  const scope = capture();
  const controller = new AbortController();
  operations.add(controller);
  importingBusy.value = true;
  importError.value = "";
  const pending = [...pendingImports.value];
  try {
    for (const entry of pending) {
      if (!current(scope) || controller.signal.aborted) return;
      entry.error = "";
      // Imports add new endpoints; existing services retain their configuration.
      if (serverAt(entry.url)) {
        entry.status = "existing";
        delete entry.token;
        continue;
      }
      try {
        const result = await saveMcpServer(
          {
            id: entry.id,
            name: entry.name,
            url: entry.url,
            enabled: entry.enabled,
            ...(entry.token ? { token: entry.token } : {}),
          },
          controller.signal,
        );
        if (!current(scope) || controller.signal.aborted) return;
        invalidateRead();
        upsert(result);
        entry.status = "saved";
        delete entry.token;
      } catch (cause) {
        if (!current(scope) || controller.signal.aborted) return;
        entry.status = "failed";
        entry.error = failure(cause, "添加失败，请重试。");
      }
    }
    if (current(scope) && (savedImports.value || existingImports.value)) {
      const added = savedImports.value
        ? `已添加 ${savedImports.value} 个工具服务`
        : "";
      const skipped = existingImports.value
        ? `已存在 ${existingImports.value} 个，已跳过`
        : "";
      notice.value = `${[added, skipped].filter(Boolean).join("；")}。${savedImports.value ? "请到伙伴设置中选择允许使用的工具。" : ""}`;
      tab.value = "installed";
      category.value = "全部";
      query.value = "";
    }
  } finally {
    operations.delete(controller);
    if (current(scope)) importingBusy.value = false;
  }
}
function resetAccount() {
  generation++;
  readGeneration++;
  importRevision++;
  readController?.abort();
  for (const controller of operations) controller.abort();
  operations.clear();
  for (const controller of testControllers.values()) controller.abort();
  testControllers.clear();
  for (const key of Object.keys(testState)) delete testState[key];
  for (const key of Object.keys(busy)) delete busy[key];
  for (const entry of importEntries.value) delete entry.token;
  servers.value = [];
  tab.value = "discover";
  query.value = "";
  category.value = "全部";
  importEntries.value = [];
  importWarnings.value = [];
  importError.value = "";
  importText.value = "";
  Object.assign(form, {
    id: "",
    name: "",
    url: "",
    token: "",
    enabled: true,
    hasToken: false,
    clearToken: false,
  });
  formError.value = "";
  editing.value = false;
  importing.value = false;
  selectedPreset.value = undefined;
  removing.value = undefined;
  saving.value = false;
  deleting.value = false;
  importingBusy.value = false;
  readingFile.value = false;
  loaded.value = false;
  loading.value = false;
  notice.value = "";
  error.value = "";
}
function switchTab(next: "discover" | "installed") {
  tab.value = next;
  document
    .getElementById(
      next === "discover" ? "mcp-discover-tab" : "mcp-installed-tab",
    )
    ?.focus();
}
watch(
  [
    () => authState.status,
    () => authState.user?.id,
    () => authState.accessToken,
  ],
  () => {
    resetAccount();
    if (alive && authState.status === "authenticated") void loadServers();
  },
  { flush: "sync" },
);
onMounted(loadServers);
onBeforeUnmount(() => {
  alive = false;
  resetAccount();
});
</script>

<template>
  <div class="page mcp-store-page">
    <header class="store-heading">
      <div class="store-title">
        <h1>MCP 商店</h1>
        <p>为伙伴添加工具，让想法多一些可能。</p>
      </div>
      <div class="store-toolbar" role="group" aria-label="工具管理操作">
        <button
          class="btn refresh-button"
          aria-label="刷新工具服务"
          :disabled="loading"
          @click="loadServers"
        >
          <RefreshCw :size="16" :class="{ 'server-spinner': loading }" />刷新
        </button>
        <button class="btn" @click="open()">
          <Plus :size="16" />自定义添加
        </button>
        <button class="btn store-import" @click="openImport">
          <Upload :size="16" />导入配置
        </button>
      </div>
    </header>
    <p v-if="notice" class="tools-notice" role="status">
      <Check :size="16" /><span>{{ notice }}</span
      ><button class="btn icon" aria-label="关闭提示" @click="notice = ''">
        <X :size="15" />
      </button>
    </p>
    <div v-if="error" class="tools-error load-error" role="alert">
      <p>{{ error }}</p>
      <button class="btn" :disabled="loading" @click="loadServers">
        重新读取
      </button>
    </div>
    <div class="store-tabs" role="tablist" aria-label="工具浏览方式">
      <button
        id="mcp-discover-tab"
        role="tab"
        :aria-selected="tab === 'discover'"
        aria-controls="mcp-results"
        :tabindex="tab === 'discover' ? 0 : -1"
        @click="tab = 'discover'"
        @keydown.right.prevent="switchTab('installed')"
        @keydown.left.prevent="switchTab('installed')"
      >
        发现</button
      ><button
        id="mcp-installed-tab"
        role="tab"
        :aria-selected="tab === 'installed'"
        aria-controls="mcp-results"
        :tabindex="tab === 'installed' ? 0 : -1"
        @click="tab = 'installed'"
        @keydown.left.prevent="switchTab('discover')"
        @keydown.right.prevent="switchTab('discover')"
      >
        已添加<span>{{ servers.length }}</span>
      </button>
    </div>
    <div class="store-filters">
      <div class="store-search">
        <Search :size="18" /><input
          v-model="query"
          aria-label="搜索工具"
          placeholder="搜索工具、能力或服务"
          type="search"
        /><button
          v-if="query"
          class="btn icon"
          aria-label="清空搜索"
          @click="query = ''"
        >
          <X :size="16" />
        </button>
      </div>
      <nav class="store-categories" aria-label="工具分类">
        <button
          v-for="item in categories"
          :key="item"
          :aria-pressed="category === item"
          @click="category = item"
        >
          {{ item }}
        </button>
      </nav>
    </div>
    <section
      id="mcp-results"
      role="tabpanel"
      :aria-labelledby="
        tab === 'discover' ? 'mcp-discover-tab' : 'mcp-installed-tab'
      "
      class="store-results"
    >
      <template v-if="tab === 'discover'">
        <div class="list-heading">
          <h2>
            {{
              category === "全部"
                ? query
                  ? "搜索结果"
                  : "发现好工具"
                : category
            }}
          </h2>
          <span>{{ filteredCatalog.length }} 个工具</span>
        </div>
        <div v-if="filteredCatalog.length" class="catalog-list">
          <article
            v-for="item in filteredCatalog"
            :key="item.id"
            class="catalog-card"
          >
            <span
              class="catalog-icon"
              :data-category="item.category"
              aria-hidden="true"
              ><component
                :is="iconFor(item.icon)"
                :size="23"
                :stroke-width="1.7"
            /></span>
            <div class="catalog-content">
              <button
                class="catalog-name"
                :aria-label="`查看${item.name}详情`"
                @click="openPreset(item)"
              >
                <h3>{{ item.name }}</h3>
                <ArrowUpRight :size="14" />
              </button>
              <p>{{ item.description }}</p>
              <div class="catalog-tags">
                <span>{{ item.category }}</span
                ><span :class="{ 'requires-key': item.needsToken }"
                  ><KeyRound v-if="item.needsToken" :size="11" />{{
                    item.needsToken ? "需密钥" : "免密钥"
                  }}</span
                >
              </div>
            </div>
            <button
              class="btn catalog-add"
              :class="{ 'is-added': !!serverAt(item.url) }"
              :aria-label="`${serverAt(item.url) ? '已添加' : '添加'}${item.name}`"
              :disabled="!loaded || !!serverAt(item.url)"
              @click="openPreset(item)"
            >
              <Check v-if="serverAt(item.url)" :size="15" /><Plus
                v-else
                :size="15"
              />{{ serverAt(item.url) ? "已添加" : "添加" }}
            </button>
          </article>
        </div>
        <div v-else class="store-empty">
          <Search :size="30" :stroke-width="1.4" />
          <h3>没有找到匹配的工具</h3>
          <p>换个关键词，或添加自己的 MCP 服务。</p>
          <button
            class="btn"
            @click="
              query = '';
              category = '全部';
            "
          >
            查看全部工具
          </button>
        </div>
        <p class="store-footnote">
          添加后，在伙伴设置中选择授权，即可让 TA 使用这些工具。
        </p>
      </template>
      <template v-else>
        <div class="list-heading">
          <h2>我的工具</h2>
          <span>{{ filteredServers.length }} 个服务</span>
        </div>
        <p v-if="loading && !loaded" class="loading-copy" role="status">
          正在读取工具服务…
        </p>
        <div v-else-if="!servers.length && !error" class="store-empty">
          <PlugZap :size="32" :stroke-width="1.4" />
          <h3>还没有工具服务</h3>
          <p>在发现页挑选工具，或导入已有的配置。</p>
          <button class="btn" @click="tab = 'discover'">去发现工具</button>
        </div>
        <div v-else-if="!filteredServers.length && !error" class="store-empty">
          <Search :size="30" />
          <h3>没有匹配的已添加工具</h3>
          <button
            class="btn"
            @click="
              query = '';
              category = '全部';
            "
          >
            清除筛选
          </button>
        </div>
        <div
          v-if="filteredServers.length"
          class="tool-server-list"
          aria-label="已添加工具服务列表"
        >
          <article
            v-for="server in filteredServers"
            :key="server.id"
            class="tool-server"
          >
            <header>
              <span
                class="catalog-icon"
                :data-category="catalogFor(server)?.category"
                aria-hidden="true"
                ><component
                  :is="iconFor(catalogFor(server)?.icon || '')"
                  :size="22"
              /></span>
              <div class="server-identity">
                <h3>{{ server.name }}</h3>
                <p class="server-url">{{ displayUrl(server.url) }}</p>
                <span>{{
                  server.hasToken ? "已配置访问凭据" : "未配置访问凭据"
                }}</span>
              </div>
              <button
                class="server-switch"
                role="switch"
                :aria-checked="server.enabled"
                :aria-label="`${server.enabled ? '停用' : '启用'}${server.name}`"
                :disabled="busy[server.id]"
                @click="toggle(server)"
              >
                <span class="switch-track"><span /></span
                ><span>{{ server.enabled ? "已启用" : "已停用" }}</span>
              </button>
            </header>
            <div class="server-actions">
              <button
                class="btn"
                :disabled="testState[server.id]?.loading || busy[server.id]"
                @click="test(server)"
              >
                <LoaderCircle
                  v-if="testState[server.id]?.loading"
                  class="server-spinner"
                  :size="15"
                /><PlugZap v-else :size="15" />{{
                  testState[server.id]?.loading ? "正在连接…" : "测试连接"
                }}</button
              ><span class="action-spacer" /><button
                class="btn icon"
                :aria-label="`编辑${server.name}`"
                :disabled="busy[server.id]"
                @click="open(server)"
              >
                <Pencil :size="16" /></button
              ><button
                class="btn icon"
                :aria-label="`删除${server.name}`"
                :disabled="busy[server.id]"
                @click="removing = server"
              >
                <Trash2 :size="16" />
              </button>
            </div>
            <p
              v-if="testState[server.id]?.error"
              class="tools-error"
              role="status"
            >
              {{ testState[server.id]?.error }}
            </p>
            <details
              v-if="testState[server.id]?.tools"
              class="discovered-tools"
              open
            >
              <summary>
                连接成功 · {{ testState[server.id]?.tools?.length }} 个工具
              </summary>
              <p v-if="!testState[server.id]?.tools?.length">
                此服务暂未提供可用工具。
              </p>
              <ul v-else>
                <li
                  v-for="tool in testState[server.id]?.tools"
                  :key="tool.name"
                >
                  <strong>{{ tool.name }}</strong>
                  <p v-if="tool.description">{{ tool.description }}</p>
                </li>
              </ul>
            </details>
          </article>
        </div>
      </template>
    </section>
    <AppDialog
      v-if="editing"
      compact
      :dismissible="!saving"
      :title="
        selectedPreset
          ? selectedPreset.name
          : form.id
            ? '编辑工具服务'
            : '自定义添加'
      "
      @close="close"
    >
      <div v-if="selectedPreset" class="preset-detail">
        <span class="catalog-icon detail-icon"
          ><component :is="iconFor(selectedPreset.icon)" :size="27"
        /></span>
        <p>{{ selectedPreset.description }}</p>
        <div class="catalog-tags">
          <span v-for="tag in selectedPreset.tags" :key="tag">{{ tag }}</span
          ><span>{{ selectedPreset.needsToken ? "需密钥" : "免密钥" }}</span>
        </div>
        <p v-if="selectedPreset.note" class="detail-note">
          {{ selectedPreset.note }}
        </p>
        <a
          :href="selectedPreset.website"
          target="_blank"
          rel="noopener noreferrer"
          class="detail-website"
          >访问官网<ArrowUpRight :size="14"
        /></a>
      </div>
      <form id="agent-server-form" class="mcp-form" @submit.prevent="save">
        <div class="field">
          <label for="agent-server-name">服务名称</label
          ><input
            id="agent-server-name"
            v-model="form.name"
            required
            maxlength="100"
            placeholder="例如：资料搜索"
            :disabled="saving"
          />
        </div>
        <div class="field">
          <label for="agent-server-url">MCP 服务地址</label
          ><input
            id="agent-server-url"
            v-model="form.url"
            type="url"
            required
            maxlength="2048"
            placeholder="https://example.com/mcp"
            autocomplete="off"
            :disabled="saving"
          />
        </div>
        <div class="field">
          <label for="agent-server-token"
            >{{ credentialLabel
            }}<span class="muted"
              >（{{ selectedPreset?.needsToken ? "必填" : "选填" }}）</span
            ></label
          ><input
            id="agent-server-token"
            v-model="form.token"
            type="password"
            autocomplete="new-password"
            :placeholder="
              form.clearToken
                ? '保存后清除已保存的凭据'
                : form.hasToken
                  ? '已配置，留空保留原凭据'
                  : '服务要求的访问令牌'
            "
            maxlength="8192"
            :disabled="saving || form.clearToken"
          /><small v-if="form.hasToken" class="field-help"
            >已保存的凭据不会显示；输入新凭据可替换。</small
          >
        </div>
        <label v-if="form.hasToken" class="server-toggle"
          ><span>清除已保存的凭据</span
          ><input
            v-model="form.clearToken"
            type="checkbox"
            :disabled="saving || !!form.token.trim()" /></label
        ><label class="server-toggle"
          ><span>启用此服务</span
          ><input v-model="form.enabled" type="checkbox" :disabled="saving"
        /></label>
        <p v-if="formError" class="tools-error" role="alert">{{ formError }}</p>
        <p class="field-help">保存后，前往伙伴设置选择允许使用此服务的伙伴。</p>
      </form>
      <template #footer
        ><button class="btn" :disabled="saving" @click="close">取消</button
        ><button
          class="btn primary"
          type="submit"
          form="agent-server-form"
          :disabled="saving || !loaded"
        >
          {{ saving ? "正在保存…" : form.id ? "保存服务" : "添加工具" }}
        </button></template
      >
    </AppDialog>
    <AppDialog
      v-if="importing"
      compact
      :dismissible="!importingBusy"
      title="导入 MCP 配置"
      @close="closeImport"
    >
      <div class="mcp-import">
        <p class="import-copy">
          粘贴已有的 MCP JSON 配置，或选择本地文件。先预览，再选择要添加的服务。
        </p>
        <template v-if="!importEntries.length"
          ><div class="field">
            <label for="mcp-import-text">配置 JSON</label
            ><textarea
              id="mcp-import-text"
              v-model="importText"
              rows="7"
              :placeholder="importPlaceholder"
              autocomplete="off"
              spellcheck="false"
              :disabled="importingBusy || readingFile"
            />
          </div>
          <input
            ref="importFile"
            class="file-input"
            type="file"
            accept=".json,application/json"
            aria-label="选择 MCP 配置文件"
            @change="readImportFile"
          /><button
            class="btn"
            :disabled="readingFile"
            @click="importFile?.click()"
          >
            <FileJson :size="16" />{{
              readingFile ? "正在读取…" : "选择 JSON 文件"
            }}
          </button>
          <p class="field-help">
            支持远程 HTTPS 服务；使用本机命令启动的 stdio 服务无法直接添加。
          </p></template
        ><template v-else
          ><p class="import-summary">
            已识别 {{ importEntries.length }} 个服务<span v-if="savedImports">
              · 已添加 {{ savedImports }} 个</span
            ><span v-if="existingImports">
              · 已存在 {{ existingImports }} 个，已跳过</span
            >
          </p>
          <div class="import-preview">
            <label
              v-for="(entry, index) in importEntries"
              :key="`${entry.url}-${index}`"
              class="import-entry"
              ><input
                v-model="entry.selected"
                type="checkbox"
                :disabled="
                  entry.status === 'saved' ||
                  entry.status === 'existing' ||
                  importingBusy
                "
                :aria-label="`选择导入${entry.name}`" /><span
                class="import-entry-body"
                ><strong>{{ entry.name }}</strong
                ><span>{{ displayUrl(entry.url) }}</span
                ><small>{{
                  entry.status === "saved"
                    ? "已添加"
                    : entry.status === "existing"
                      ? "已存在 · 已跳过"
                      : entry.token
                        ? "包含访问凭据 · 不显示"
                        : "无访问凭据"
                }}</small
                ><small v-if="entry.error" class="tools-error">{{
                  entry.error
                }}</small></span
              ><Check
                v-if="entry.status === 'saved' || entry.status === 'existing'"
                :size="17"
            /></label></div
        ></template>
        <ul v-if="importWarnings.length" class="import-warnings">
          <li v-for="(warning, index) in importWarnings" :key="index">
            {{ warning }}
          </li>
        </ul>
        <p v-if="importError" class="tools-error" role="alert">
          {{ importError }}
        </p>
      </div>
      <template #footer
        ><button class="btn" :disabled="importingBusy" @click="closeImport">
          {{ savedImports || existingImports ? "完成" : "取消" }}</button
        ><button
          v-if="!importEntries.length"
          class="btn primary"
          :disabled="!importText.trim() || readingFile"
          @click="previewImport"
        >
          预览配置</button
        ><button
          v-else-if="pendingImports.length"
          class="btn primary"
          :disabled="importingBusy"
          @click="commitImport"
        >
          {{
            importingBusy ? "正在添加…" : `添加所选（${pendingImports.length}）`
          }}
        </button></template
      >
    </AppDialog>
    <AppDialog
      v-if="removing"
      compact
      :dismissible="!deleting"
      title="删除工具服务"
      @close="!deleting && (removing = undefined)"
      ><p>删除「{{ removing.name }}」？伙伴将无法继续使用此服务。</p>
      <template #footer
        ><button class="btn" :disabled="deleting" @click="removing = undefined">
          取消</button
        ><button class="btn danger" :disabled="deleting" @click="remove">
          {{ deleting ? "正在删除…" : "删除服务" }}
        </button></template
      ></AppDialog
    >
  </div>
</template>

<style scoped>
.mcp-store-page {
  width: min(1120px, 100%);
  padding-bottom: 36px;
}
.store-heading {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 20px;
  padding: 6px 0 28px;
}
.store-title {
  min-width: 0;
}
.store-heading h1 {
  margin: 0;
  font-size: 27px;
  font-weight: 600;
  letter-spacing: -0.5px;
}
.store-heading p {
  margin: 7px 0 0;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.7;
}
.mcp-store-page .btn {
  min-height: 44px;
  border-radius: 9px;
}
.mcp-store-page .btn.icon {
  min-width: 44px;
}
.refresh-button {
  flex: none;
}
.store-toolbar {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  padding-top: 2px;
}
.store-toolbar .btn {
  background: var(--panel);
  border: 1px solid var(--line);
  font-size: 13px;
  padding-inline: 14px;
}
.store-tabs {
  display: flex;
  gap: 28px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 0;
}
.store-tabs > button {
  position: relative;
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 48px;
  padding: 0 2px 10px;
  border: 0;
  background: transparent;
  color: var(--muted);
  font-size: 15px;
  cursor: pointer;
}
.store-tabs > button[aria-selected="true"] {
  color: var(--ink);
  font-weight: 600;
}
.store-tabs > button[aria-selected="true"]::after {
  content: "";
  position: absolute;
  bottom: -1px;
  left: 0;
  right: 0;
  height: 2px;
  border-radius: 2px;
  background: var(--ink);
}
.store-tabs span {
  min-width: 20px;
  padding: 1px 5px;
  border-radius: 6px;
  background: var(--soft);
  color: var(--muted);
  font-size: 11px;
  font-weight: 400;
  text-align: center;
}
.store-filters {
  display: grid;
  grid-template-columns: minmax(220px, 300px) minmax(0, 1fr);
  align-items: center;
  gap: 20px;
  padding: 20px 0 24px;
}
.store-search {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  min-height: 44px;
  padding-left: 12px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--panel);
  color: var(--muted);
}
.store-search > svg {
  flex: none;
}
.store-search input {
  flex: 1;
  min-width: 0;
  width: 100%;
  min-height: 44px;
  padding: 8px 10px 8px 0;
  border: 0;
  border-radius: 9px;
  outline: none;
  box-shadow: none;
  background: transparent;
  font-size: 14px;
}
.store-search:focus-within {
  border-color: var(--accent);
}
.store-search input::-webkit-search-cancel-button {
  display: none;
}
.store-categories {
  display: flex;
  gap: 2px;
  min-width: 0;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  padding-block: 0;
}
.store-categories::-webkit-scrollbar {
  display: none;
}
.store-categories button {
  flex: none;
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.store-categories button[aria-pressed="true"] {
  color: var(--ink);
  background: var(--soft);
  border-color: transparent;
}
.list-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0 0 4px;
}
.list-heading h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
}
.list-heading > span {
  font-size: 11px;
  color: var(--muted);
}
.catalog-list {
  display: grid;
  gap: 0;
}
.catalog-card {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) 88px;
  align-items: center;
  column-gap: 18px;
  padding: 20px 0;
  border: 0;
  border-bottom: 1px solid var(--line);
  border-radius: 0;
  background: transparent;
}
.catalog-card:last-child,
.tool-server:last-child {
  border-bottom-color: transparent;
}
.catalog-icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 52px;
  height: 52px;
  border: 1px solid var(--line);
  border-radius: 15px;
  color: #6796eb;
  background: var(--panel);
}
.catalog-icon[data-category="图片与素材"],
.catalog-icon[data-category="知识与文档"] {
  color: #9681d9;
}
.catalog-content {
  min-width: 0;
}
.catalog-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  max-width: 100%;
  margin: -4px 0 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  text-align: left;
  cursor: pointer;
}
.catalog-name h3,
.server-identity h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 500;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.catalog-name > svg {
  color: var(--muted);
  flex: none;
}
.catalog-content > p {
  margin: 1px 0 7px;
  max-width: 720px;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.catalog-tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.catalog-tags > span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border-radius: 0;
  background: transparent;
  font-size: 10px;
  color: var(--muted);
  line-height: 1.7;
}
.catalog-tags > span + span::before {
  content: "";
  width: 2px;
  height: 2px;
  margin-right: 3px;
  border-radius: 50%;
  background: var(--muted);
}
.catalog-add {
  align-self: center;
  min-width: 82px;
  margin-left: 0;
  border: 1px solid var(--line);
  background: var(--panel);
  font-size: 12px;
  color: var(--ink);
}
.catalog-add.is-added {
  background: transparent;
  border-color: transparent;
  color: var(--muted);
  opacity: 1;
}
.store-footnote {
  margin: 24px 6px 0;
  text-align: center;
  font-size: 11px;
  line-height: 1.8;
  color: var(--muted);
}
.store-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 48px 12px;
  text-align: center;
  color: var(--muted);
}
.store-empty > svg {
  margin-bottom: 14px;
}
.store-empty h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 500;
  color: var(--ink);
}
.store-empty p {
  margin: 10px 0 18px;
  font-size: 12px;
  line-height: 1.8;
}
.store-empty > .btn {
  margin-top: 12px;
  border: 1px solid var(--line);
}
.tools-notice {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 6px 8px 6px 14px;
  border: 1px solid var(--line);
  border-radius: 11px;
  background: var(--panel);
  font-size: 12px;
  line-height: 1.7;
}
.tools-notice > svg {
  flex: none;
}
.tools-notice > span {
  flex: 1;
}
.tools-error {
  color: var(--danger);
  font-size: 12px;
  line-height: 1.8;
  overflow-wrap: anywhere;
}
.load-error {
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
}
.load-error > p {
  margin-top: 0;
}
.loading-copy {
  padding: 20px 0;
  color: var(--muted);
  font-size: 13px;
}
.tool-server-list {
  display: grid;
  gap: 0;
}
.tool-server {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 20px;
  min-width: 0;
  padding: 22px 0;
  border: 0;
  border-bottom: 1px solid var(--line);
  border-radius: 0;
  background: transparent;
}
.tool-server > header {
  display: flex;
  align-items: center;
  gap: 18px;
  min-width: 0;
}
.server-identity {
  flex: 1;
  min-width: 0;
}
.server-identity > span {
  display: block;
  margin-top: 3px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.6;
}
.server-url {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.server-actions {
  display: flex;
  gap: 6px;
  align-items: center;
}
.server-actions > .btn:not(.icon) {
  border: 1px solid var(--line);
  font-size: 12px;
}
.server-actions > .btn.icon {
  border-color: transparent;
  background: transparent;
  color: var(--muted);
}
.server-actions > .btn.icon:hover {
  border-color: var(--line);
  background: var(--soft);
  color: var(--ink);
}
.tool-server > .tools-error,
.tool-server > .discovered-tools {
  grid-column: 1 / -1;
  margin-left: 70px;
}
.action-spacer {
  flex: 1;
}
.server-switch {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  flex: none;
  min-width: 52px;
  min-height: 48px;
  padding: 0;
  border: 0;
  background: transparent;
  font-size: 10px;
  color: var(--muted);
  cursor: pointer;
}
.switch-track {
  display: block;
  width: 36px;
  height: 20px;
  border-radius: 12px;
  background: var(--line);
  padding: 2px;
}
.switch-track > span {
  display: block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--panel);
  transition: transform 0.15s;
}
.server-switch[aria-checked="true"] .switch-track {
  background: var(--accent);
}
.server-switch[aria-checked="true"] .switch-track > span {
  transform: translateX(16px);
}
.discovered-tools {
  margin-top: 14px;
  border-top: 1px solid var(--line);
  padding-top: 6px;
  font-size: 12px;
}
.discovered-tools summary {
  cursor: pointer;
  min-height: 44px;
  padding: 12px 0;
  color: var(--muted);
}
.discovered-tools ul {
  list-style: none;
  padding: 0;
  margin: 0;
  max-height: 260px;
  overflow: auto;
}
.discovered-tools li {
  padding: 8px 0;
  overflow-wrap: anywhere;
}
.discovered-tools strong {
  font-size: 12px;
  font-weight: 500;
}
.discovered-tools p {
  margin: 4px 0 0;
  color: var(--muted);
  line-height: 1.7;
  white-space: pre-wrap;
}
.preset-detail {
  padding: 4px 0 22px;
  margin-bottom: 20px;
  border-bottom: 1px solid var(--line);
}
.detail-icon {
  width: 54px;
  height: 54px;
  border-radius: 14px;
  margin-bottom: 14px;
}
.preset-detail > p {
  color: var(--muted);
  font-size: 13px;
  line-height: 1.9;
  margin: 0 0 14px;
}
.preset-detail .detail-note {
  margin: 15px 0 4px;
  font-size: 12px;
}
.detail-website {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 44px;
  font-size: 12px;
  color: var(--ink);
}
.mcp-form {
  display: grid;
  gap: 17px;
}
.mcp-form .field {
  margin: 0;
  gap: 8px;
}
.mcp-form input:not([type="checkbox"]),
.mcp-import textarea {
  font-size: 16px;
}
.field-help {
  color: var(--muted);
  font-size: 11px;
  line-height: 1.8;
}
.mcp-form > .field-help {
  margin: 0;
}
.server-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 44px;
  font-size: 13px;
  cursor: pointer;
}
.server-toggle input,
.import-entry > input {
  flex: none;
  width: 18px;
  height: 18px;
  accent-color: var(--accent);
}
.mcp-import {
  display: grid;
  gap: 16px;
}
.import-copy {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.8;
}
.mcp-import .field {
  margin: 0;
}
.mcp-import textarea {
  width: 100%;
  min-width: 0;
  max-height: 220px;
  resize: vertical;
  line-height: 1.6;
  padding: 12px;
  font-family: ui-monospace, monospace;
}
.file-input {
  display: none;
}
.mcp-import > .btn {
  justify-self: start;
  border: 1px solid var(--line);
  min-height: 44px;
}
.import-summary {
  font-size: 12px;
  margin: 0;
  color: var(--muted);
}
.import-preview {
  display: grid;
  gap: 10px;
}
.import-entry {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 14px 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  cursor: pointer;
  min-height: 60px;
}
.import-entry > input {
  margin-top: 3px;
}
.import-entry > svg {
  margin-top: 3px;
  color: var(--muted);
  flex: none;
}
.import-entry-body {
  display: grid;
  gap: 5px;
  flex: 1;
  min-width: 0;
}
.import-entry-body strong {
  font-size: 13px;
  font-weight: 500;
  overflow-wrap: anywhere;
}
.import-entry-body > span,
.import-entry-body > small {
  color: var(--muted);
  font-size: 11px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.import-entry-body > .tools-error {
  color: var(--danger);
}
.import-warnings {
  margin: 0;
  padding-left: 17px;
  font-size: 11px;
  color: var(--muted);
  line-height: 1.8;
  overflow-wrap: anywhere;
}
.server-spinner {
  animation: server-spin 1s linear infinite;
}
@keyframes server-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (max-width: 820px) {
  .store-heading {
    gap: 16px;
    padding-bottom: 20px;
  }
  .store-toolbar {
    width: 100%;
  }
  .store-filters {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    padding-block: 14px 18px;
  }
  .store-search {
    max-width: none;
  }
  .tool-server {
    grid-template-columns: minmax(0, 1fr);
    row-gap: 10px;
  }
  .server-actions {
    margin-left: 70px;
  }
}
@media (max-width: 480px) {
  .store-search input {
    font-size: 16px;
  }
  .store-heading {
    padding-top: 2px;
    gap: 8px;
  }
  .store-heading h1 {
    font-size: 24px;
  }
  .store-heading p {
    font-size: 12px;
    margin-top: 6px;
  }
  .store-toolbar {
    gap: 7px;
    padding-top: 0;
  }
  .store-toolbar .btn {
    padding-inline: 11px;
    font-size: 12px;
  }
  .store-toolbar .refresh-button {
    padding-inline: 9px;
  }
  .store-categories {
    margin-right: 0;
  }
  .store-categories button {
    padding-inline: 11px;
  }
  .list-heading {
    margin-bottom: 0;
  }
  .catalog-card {
    grid-template-columns: 42px minmax(0, 1fr) 76px;
    gap: 12px;
    padding: 16px 0;
  }
  .catalog-card > .catalog-icon {
    width: 42px;
    height: 42px;
    border-radius: 12px;
  }
  .catalog-name h3 {
    font-size: 14px;
  }
  .catalog-content > p {
    margin: 2px 0 6px;
    font-size: 12px;
    line-height: 1.75;
  }
  .catalog-add {
    grid-column: 3;
    min-width: 76px;
    padding-inline: 8px;
    font-size: 11px;
  }
  .catalog-tags {
    gap: 6px;
  }
  .catalog-tags > span {
    font-size: 10px;
  }
  .tool-server {
    padding: 18px 0;
  }
  .tool-server > header {
    gap: 12px;
  }
  .tool-server .catalog-icon {
    width: 42px;
    height: 42px;
    border-radius: 12px;
  }
  .server-identity h3 {
    font-size: 14px;
  }
  .server-switch {
    min-width: 44px;
  }
  .server-actions,
  .tool-server > .tools-error,
  .tool-server > .discovered-tools {
    margin-left: 54px;
  }
  .store-footnote {
    margin-top: 20px;
    text-align: left;
  }
  .mcp-store-page {
    padding-bottom: 28px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .server-spinner {
    animation: none;
  }
  .switch-track > span {
    transition: none;
  }
}
</style>
