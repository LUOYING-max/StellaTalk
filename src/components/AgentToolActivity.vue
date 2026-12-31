<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  Check,
  ChevronDown,
  Clock3,
  LoaderCircle,
  Wrench,
} from "lucide-vue-next";
import type { ToolExecution } from "../data/models";
import { isToolConfirmationPending } from "../core/agent/confirmation";

const props = defineProps<{
  executions: ToolExecution[];
  conversationId?: string;
}>();
const emit = defineEmits<{
  confirm: [decision: { id: string; approved: boolean }];
}>();
const expanded = ref(false);
const submitted = ref(new Set<string>());
const visibleExecutions = computed(() =>
  props.executions.filter(
    (execution) =>
      (execution.status === "awaiting_confirmation" &&
        canConfirm(execution.id)) ||
      (execution.name !== "send_media" &&
        (execution.status === "running" || execution.status === "success")),
  ),
);
const active = computed(
  () =>
    visibleExecutions.value.some(
      (execution) => execution.status === "running",
    ) || waiting.value,
);
const waiting = computed(() =>
  visibleExecutions.value.some(
    (execution) =>
      execution.status === "awaiting_confirmation" && canConfirm(execution.id),
  ),
);
const heading = computed(() =>
  waiting.value
    ? "有一项操作需要确认"
    : active.value
      ? "正在使用工具"
      : "已使用工具",
);
const statuses: Record<ToolExecution["status"], string> = {
  running: "进行中",
  success: "已完成",
  error: "未完成",
  cancelled: "已取消",
  awaiting_confirmation: "等待确认",
  rejected: "已拒绝",
};
watch(
  active,
  (value, previous) => {
    if (value || previous) expanded.value = value;
  },
  { immediate: true },
);
watch(
  () =>
    props.executions
      .map((execution) => `${execution.id}:${execution.status}`)
      .join(","),
  () => {
    submitted.value = new Set(
      [...submitted.value].filter((id) =>
        props.executions.some(
          (execution) =>
            execution.id === id && execution.status === "awaiting_confirmation",
        ),
      ),
    );
  },
);
function confirm(id: string, approved: boolean) {
  if (submitted.value.has(id) || !canConfirm(id)) return;
  submitted.value.add(id);
  emit("confirm", { id, approved });
}
function canConfirm(id: string) {
  return (
    !!props.conversationId &&
    isToolConfirmationPending(props.conversationId, id)
  );
}
function duration(execution: ToolExecution) {
  if (!execution.completedAt) return "";
  return `${Math.max(0, (execution.completedAt - execution.startedAt) / 1000).toFixed(1)}s`;
}
</script>

<template>
  <details
    v-if="visibleExecutions.length"
    class="agent-tool-activity"
    :open="expanded"
    @toggle="expanded = ($event.target as HTMLDetailsElement).open"
    @pointerdown.stop
    @contextmenu.stop
    @keydown.stop
  >
    <summary>
      <LoaderCircle v-if="active && !waiting" class="tool-spinner" :size="14" />
      <Clock3 v-else-if="waiting" :size="14" />
      <Wrench v-else :size="14" />
      <span>{{ heading }}</span
      ><span class="tool-count">{{ visibleExecutions.length }}</span>
      <ChevronDown class="tool-chevron" :size="14" />
    </summary>
    <ol class="tool-executions" aria-label="工具执行记录">
      <li
        v-for="execution in visibleExecutions"
        :key="execution.id"
        :class="`tool-${execution.status}`"
      >
        <div class="tool-step-heading">
          <LoaderCircle
            v-if="execution.status === 'running'"
            class="tool-spinner"
            :size="13"
          />
          <Check v-else-if="execution.status === 'success'" :size="13" />
          <Clock3
            v-else-if="execution.status === 'awaiting_confirmation'"
            :size="13"
          />
          <strong>{{ execution.label || "工具操作" }}</strong>
          <span class="tool-step-status">{{
            execution.status === "awaiting_confirmation" &&
            !canConfirm(execution.id)
              ? "确认已结束"
              : statuses[execution.status]
          }}</span>
          <time v-if="duration(execution)">{{ duration(execution) }}</time>
        </div>
        <p v-if="execution.summary" class="tool-summary">
          {{ execution.summary }}
        </p>
        <div
          v-if="
            execution.status === 'awaiting_confirmation' &&
            canConfirm(execution.id)
          "
          class="tool-confirmation"
        >
          <p>确认后才会执行这项操作。</p>
          <div>
            <button
              class="btn small secondary"
              type="button"
              :disabled="submitted.has(execution.id)"
              @click.stop="confirm(execution.id, false)"
            >
              拒绝
            </button>
            <button
              class="btn small primary"
              type="button"
              :disabled="submitted.has(execution.id)"
              @click.stop="confirm(execution.id, true)"
            >
              {{ submitted.has(execution.id) ? "处理中…" : "确认执行" }}
            </button>
          </div>
        </div>
      </li>
    </ol>
  </details>
</template>

<style scoped>
.agent-tool-activity {
  width: min(100%, 480px);
  margin: 6px 0 10px;
  border: 1px solid var(--line);
  border-radius: 10px;
  color: var(--muted);
  background: var(--panel);
  overflow: hidden;
  font-size: 12px;
}
.agent-tool-activity > summary {
  display: flex;
  gap: 7px;
  align-items: center;
  min-height: 40px;
  padding: 10px 12px;
  cursor: pointer;
  list-style: none;
}
.agent-tool-activity > summary::-webkit-details-marker {
  display: none;
}
.tool-count {
  font-variant-numeric: tabular-nums;
  opacity: 0.7;
}
.tool-chevron {
  margin-left: auto;
  transition: transform 0.15s;
}
.agent-tool-activity[open] > summary .tool-chevron {
  transform: rotate(180deg);
}
.tool-executions {
  list-style: none;
  margin: 0;
  padding: 0 12px 12px;
}
.tool-executions > li {
  padding: 10px 0;
  border-top: 1px solid var(--line);
}
.tool-executions > li:last-child {
  padding-bottom: 0;
}
.tool-step-heading {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.tool-step-heading > svg {
  flex-shrink: 0;
}
.tool-step-heading strong {
  color: var(--ink);
  font-size: 12px;
  font-weight: 500;
  min-width: 0;
  overflow-wrap: anywhere;
}
.tool-step-status {
  margin-left: auto;
  white-space: nowrap;
}
.tool-step-heading time {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.tool-error .tool-step-heading > svg,
.tool-error .tool-step-status {
  color: var(--danger);
}
.tool-summary {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.7;
  margin: 7px 0 0 20px;
}
.tool-confirmation {
  margin: 10px 0 0 20px;
}
.tool-confirmation p {
  line-height: 1.7;
  margin: 0 0 8px;
}
.tool-confirmation > div {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.tool-confirmation .btn {
  min-height: 36px;
}
.tool-spinner {
  animation: agent-tool-spin 1s linear infinite;
}
@keyframes agent-tool-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .tool-spinner {
    animation: none;
  }
  .tool-chevron {
    transition: none;
  }
}
</style>
