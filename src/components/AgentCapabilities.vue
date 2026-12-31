<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { ArrowUpRight, ChevronDown, RefreshCw } from "lucide-vue-next";
import type { Persona } from "../data/models";
import { listMcpServers } from "../core/agent/mcp";
import {
  createDefaultAgentConfiguration,
  resolveAgentConfiguration,
} from "../core/agent/configuration";

type Capabilities = NonNullable<Persona["agent"]>;
const props = defineProps<{
  modelValue: Capabilities;
  disabled?: boolean;
  mcpSaveStatus?: "idle" | "saving" | "saved" | "draft" | "error";
  mcpSaveError?: string;
}>();
const emit = defineEmits<{
  "update:modelValue": [value: Capabilities];
  "manage-mcp": [];
  "mcp-change": [tools: string[]];
  "retry-mcp": [];
}>();
const configuration = ref<Capabilities>({
  ...props.modelValue,
  tools: [...props.modelValue.tools],
});
watch(
  () => props.modelValue,
  (value) => {
    configuration.value = { ...value, tools: [...value.tools] };
  },
  { deep: true, flush: "sync" },
);
const builtins = [
  {
    id: "read_webpage",
    name: "读取网页",
    description: "阅读你提供的公开网页，帮助概括和回答",
  },
  {
    id: "read_memory",
    name: "查阅记忆",
    description: "查看你为 TA 保存的长期记忆",
  },
  {
    id: "search_chat_history",
    name: "搜索聊天",
    description: "寻找当前会话中聊过的内容",
  },
  {
    id: "create_reminder",
    name: "创建提醒",
    description: "提出提醒安排，由你确认后保存",
  },
  {
    id: "manage_moments",
    name: "发布与编辑动态",
    description: "按你的指派发动态、修改自己的动态，可使用聊天图片和专属图片库",
  },
  {
    id: "send_media",
    name: "发送图片与表情",
    description: "根据聊天内容，从你上传的专属素材中挑选图片或表情发送",
  },
];
const servers = ref<Awaited<ReturnType<typeof listMcpServers>>>([]);
const loading = ref(false);
const loaded = ref(false);
const error = ref("");
let controller: AbortController | undefined;
let generation = 0;
const selectedMissing = computed(() =>
  configuration.value.tools.filter(
    (id) =>
      id.startsWith("mcp:") &&
      !servers.value.some((server) => id === `mcp:${server.id}`),
  ),
);
function update(change: Partial<Capabilities>) {
  if (props.disabled) return;
  // Several controls can change before the parent echoes the emitted value.
  // Merge with the latest local choice so a later change cannot drop an MCP.
  configuration.value = {
    ...configuration.value,
    tools: [...configuration.value.tools],
    ...change,
  };
  emit("update:modelValue", {
    ...configuration.value,
    tools: [...configuration.value.tools],
  });
}
function toggleTool(id: string, selected: boolean) {
  if (props.disabled || !configuration.value.enabled) return;
  if (
    selected &&
    id.startsWith("mcp:") &&
    !servers.value.some((server) => id === `mcp:${server.id}` && server.enabled)
  )
    return;
  update({
    ...(id === "send_media" ? { mediaExplicitlyDisabled: !selected } : {}),
    tools: selected
      ? [...new Set([...configuration.value.tools, id])]
      : configuration.value.tools.filter((tool) => tool !== id),
  });
  if (id.startsWith("mcp:"))
    emit(
      "mcp-change",
      configuration.value.tools.filter((tool) => tool.startsWith("mcp:")),
    );
}
function toggleCapabilities(enabled: boolean) {
  update(resolveAgentConfiguration({
    ...configuration.value,
    enabled,
    explicitlyDisabled: !enabled,
    ...(enabled && !configuration.value.tools.length
      ? { tools: createDefaultAgentConfiguration().tools }
      : {}),
  }));
}
function toggleExtensions(event: Event) {
  if (
    (event.target as HTMLDetailsElement).open &&
    !loaded.value &&
    !loading.value
  )
    void loadServers();
}
async function loadServers() {
  controller?.abort();
  const requestController = new AbortController();
  controller = requestController;
  const current = ++generation;
  loading.value = true;
  error.value = "";
  try {
    const result = await listMcpServers(requestController.signal);
    if (current === generation) {
      servers.value = result;
      loaded.value = true;
    }
  } catch (cause) {
    if (current === generation && !requestController.signal.aborted)
      error.value =
        cause instanceof Error ? cause.message : "工具服务暂时无法读取。";
  } finally {
    if (current === generation) loading.value = false;
  }
}
onBeforeUnmount(() => {
  generation++;
  controller?.abort();
});
</script>

<template>
  <details class="agent-capabilities" aria-label="伙伴能力">
    <summary>
      <span
        >伙伴能力<small>{{
          configuration.enabled ? "已开启" : "已关闭"
        }}</small></span
      >
      <ChevronDown :size="16" aria-hidden="true" />
    </summary>
    <div class="capabilities-body">
      <label class="capabilities-heading">
        <strong>启用伙伴能力</strong>
        <input
          type="checkbox"
          aria-label="启用伙伴能力"
          :checked="configuration.enabled"
          :disabled="disabled"
          @change="
            toggleCapabilities(($event.target as HTMLInputElement).checked)
          "
        />
      </label>
      <p class="capabilities-copy">
        TA
        可以读网页、查阅记忆、搜索聊天，按你的指派发布动态，并在你确认后安排提醒。
      </p>
      <p v-if="configuration.enabled" class="capabilities-copy">
        需要使用支持工具调用的模型。
      </p>
      <div v-if="configuration.enabled" class="capabilities-options">
        <label
          v-for="tool in builtins"
          :key="tool.id"
          class="capability-option"
        >
          <input
            type="checkbox"
            :checked="configuration.tools.includes(tool.id)"
            :disabled="disabled"
            @change="
              toggleTool(tool.id, ($event.target as HTMLInputElement).checked)
            "
          />
          <span
            ><strong>{{ tool.name }}</strong
            ><small>{{ tool.description }}</small></span
          >
        </label>
        <details class="mcp-options" @toggle="toggleExtensions">
          <summary>
            <span>高级扩展与 MCP</span
            ><ChevronDown :size="15" aria-hidden="true" />
          </summary>
          <div class="service-heading">
            <strong>MCP 扩展</strong>
            <RouterLink to="/settings/agent-tools" @click="emit('manage-mcp')"
              >打开 MCP 商店<ArrowUpRight :size="13"
            /></RouterLink>
          </div>
          <div
            v-if="mcpSaveStatus === 'error'"
            class="service-error"
            role="alert"
          >
            <p>
              {{ mcpSaveError || "MCP 选择保存失败，已恢复上次保存的选择。" }}
            </p>
            <button
              class="btn small"
              type="button"
              :disabled="disabled"
              @click="emit('retry-mcp')"
            >
              重试保存
            </button>
          </div>
          <p
            v-else-if="mcpSaveStatus && mcpSaveStatus !== 'idle'"
            class="capabilities-copy"
            role="status"
          >
            {{
              mcpSaveStatus === "saving"
                ? "正在保存 MCP 选择…"
                : mcpSaveStatus === "saved"
                  ? "MCP 选择已保存"
                  : "新伙伴的 MCP 选择已保留，点击“保存伙伴”后生效。"
            }}
          </p>
          <p v-if="loading" class="capabilities-copy" role="status">
            正在读取工具服务…
          </p>
          <div v-else-if="error" class="service-error" role="status">
            <p>{{ error }}</p>
            <p>基础能力仍可使用。</p>
            <button
              class="btn small"
              type="button"
              :disabled="disabled"
              @click="loadServers"
            >
              <RefreshCw :size="13" />重新读取
            </button>
          </div>
          <template v-else>
            <label
              v-for="server in servers"
              :key="server.id"
              class="capability-option"
            >
              <input
                type="checkbox"
                :checked="configuration.tools.includes(`mcp:${server.id}`)"
                :disabled="
                  disabled ||
                  (!server.enabled &&
                    !configuration.tools.includes(`mcp:${server.id}`))
                "
                @change="
                  toggleTool(
                    `mcp:${server.id}`,
                    ($event.target as HTMLInputElement).checked,
                  )
                "
              />
              <span
                ><strong>{{ server.name }}</strong
                ><small>{{
                  server.enabled ? "允许使用此服务提供的工具" : "此服务已停用"
                }}</small></span
              >
            </label>
            <label
              v-for="(tool, index) in selectedMissing"
              :key="tool"
              class="capability-option"
            >
              <input
                type="checkbox"
                checked
                :disabled="disabled"
                @change="toggleTool(tool, false)"
              />
              <span
                ><strong
                  >不可用的服务{{
                    selectedMissing.length > 1 ? ` ${index + 1}` : ""
                  }}</strong
                ><small>取消选择后，TA 将不再尝试使用此服务</small></span
              >
            </label>
            <p
              v-if="!servers.length && !selectedMissing.length"
              class="capabilities-copy"
            >
              基础能力已内置。你可以从 MCP 商店添加更多工具，再在这里允许 TA
              使用。
            </p>
          </template>
          <label class="call-limit">
            <span>每次回复最多使用工具</span>
            <select
              aria-label="每次回复最多使用工具次数"
              :value="configuration.maxToolCalls"
              :disabled="disabled"
              @change="
                update({
                  maxToolCalls: Number(
                    ($event.target as HTMLSelectElement).value,
                  ),
                })
              "
            >
              <option
                v-for="count in [1, 2, 3, 4, 5, 6]"
                :key="count"
                :value="count"
              >
                {{ count }} 次
              </option>
            </select>
          </label>
        </details>
      </div>
    </div>
  </details>
</template>

<style scoped>
.agent-capabilities {
  min-width: 0;
  padding: 0 14px;
  border: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
  border-radius: 16px;
  background: color-mix(in srgb, var(--soft) 45%, var(--panel));
}
.agent-capabilities > summary,
.mcp-options > summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 44px;
  cursor: pointer;
  list-style: none;
}
.agent-capabilities > summary {
  padding: 13px 0;
  color: var(--ink);
  font-size: calc(13px * var(--ui-font-scale, 1));
}
.agent-capabilities > summary small {
  margin-left: 10px;
  color: var(--muted);
  font-size: 11px;
}
.agent-capabilities > summary::-webkit-details-marker,
.mcp-options > summary::-webkit-details-marker {
  display: none;
}
.agent-capabilities > summary::before,
.agent-capabilities > summary::after,
.mcp-options > summary::before,
.mcp-options > summary::after {
  display: none;
  content: none;
}
.agent-capabilities[open] > summary > svg,
.mcp-options[open] > summary > svg {
  transform: rotate(180deg);
}
.capabilities-body {
  padding: 0 0 12px;
}
.capabilities-heading,
.capabilities-heading > span,
.service-heading,
.service-heading a,
.call-limit {
  display: flex;
  align-items: center;
  gap: 8px;
}
.capabilities-heading,
.service-heading,
.call-limit {
  justify-content: space-between;
}
.capabilities-heading {
  min-height: 32px;
  cursor: pointer;
}
.capabilities-heading strong,
.capability-option strong,
.service-heading > strong {
  font-size: 13px;
  font-weight: 500;
}
.capabilities-copy,
.capability-option small,
.service-error {
  color: var(--muted);
  font-size: 12px;
  line-height: 1.7;
}
.capabilities-copy {
  margin: 4px 0 0;
}
.capabilities-options {
  margin-top: 14px;
}
.capability-option {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 9px 0;
  cursor: pointer;
}
.capability-option input {
  margin-top: 4px;
  flex-shrink: 0;
}
.capability-option > span {
  display: grid;
  gap: 2px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.service-heading {
  border-top: 1px solid var(--line);
  margin-top: 10px;
  padding-top: 14px;
}
.mcp-options {
  margin-top: 12px;
  border-top: 1px solid var(--line);
}
.mcp-options > summary {
  color: var(--muted);
  font-size: 12px;
}
.service-heading a {
  color: var(--muted);
  font-size: 12px;
  text-decoration: none;
}
.service-heading a:hover {
  color: var(--accent);
}
.service-error p {
  margin: 8px 0;
}
.call-limit {
  margin-top: 16px;
  font-size: 12px;
  color: var(--muted);
}
.call-limit select {
  width: 80px;
  min-height: 36px;
}
</style>
