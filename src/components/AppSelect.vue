<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useId,
  watch,
} from "vue";
import { Check, ChevronDown } from "lucide-vue-next";

const props = defineProps<{
  modelValue: string;
  options: { value: string; label: string }[];
  label: string;
  id?: string;
  disabled?: boolean;
  compact?: boolean;
}>();
const emit = defineEmits<{
  "update:modelValue": [value: string];
  change: [value: string];
}>();
const root = ref<HTMLElement>();
const trigger = ref<HTMLButtonElement>();
const menu = ref<HTMLElement>();
const open = ref(false);
const activeIndex = ref(0);
const upward = ref(false);
const maxHeight = ref(240);
const menuId = useId();
const selected = computed(() =>
  props.options.find((option) => option.value === props.modelValue),
);

function placeMenu() {
  const button = trigger.value;
  if (!button || !open.value) return;
  const box = button.getBoundingClientRect();
  const body = button.closest(".dialog-body")?.getBoundingClientRect();
  const viewport = window.visualViewport;
  const top = Math.max(body?.top ?? 8, viewport?.offsetTop ?? 8);
  const bottom = Math.min(
    body?.bottom ?? innerHeight - 8,
    (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight) - 8,
  );
  const below = Math.max(0, bottom - box.bottom - 6);
  const above = Math.max(0, box.top - top - 6);
  const optionHeight = props.compact ? 32 : 44;
  const desired = Math.min(240, props.options.length * optionHeight + 12);
  upward.value = below < desired && above > below;
  maxHeight.value = Math.max(0, Math.min(240, upward.value ? above : below));
}
async function revealActive() {
  await nextTick();
  menu.value?.children[activeIndex.value]?.scrollIntoView?.({
    block: "nearest",
  });
}
async function show() {
  if (props.disabled || !props.options.length) return;
  activeIndex.value = Math.max(
    0,
    props.options.findIndex((option) => option.value === props.modelValue),
  );
  open.value = true;
  await nextTick();
  placeMenu();
  await revealActive();
}
function choose(index: number) {
  const option = props.options[index];
  if (props.disabled || !option) return;
  emit("update:modelValue", option.value);
  emit("change", option.value);
  open.value = false;
}
function keydown(event: KeyboardEvent) {
  if (event.key === "Escape" && open.value) {
    event.preventDefault();
    event.stopPropagation();
    open.value = false;
    return;
  }
  if (event.key === "Tab") {
    open.value = false;
    return;
  }
  if (props.disabled || !props.options.length) return;
  if (
    !["ArrowDown", "ArrowUp", "Home", "End", "Enter", " "].includes(event.key)
  )
    return;
  event.preventDefault();
  if (event.key === "Enter" || event.key === " ") {
    if (open.value) choose(activeIndex.value);
    else void show();
    return;
  }
  if (!open.value) {
    void show();
    if (event.key === "ArrowUp" || event.key === "End")
      activeIndex.value = props.options.length - 1;
    if (event.key === "Home") activeIndex.value = 0;
  } else
    activeIndex.value =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? props.options.length - 1
          : (activeIndex.value +
              (event.key === "ArrowDown" ? 1 : -1) +
              props.options.length) %
            props.options.length;
  void revealActive();
}
function outside(event: PointerEvent) {
  if (!(event.target instanceof Node)) return;
  if (root.value?.contains(event.target) || menu.value?.contains(event.target))
    return;
  open.value = false;
}
function scrolled(event: Event) {
  if (event.target instanceof Node && menu.value?.contains(event.target))
    return;
  placeMenu();
}
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) open.value = false;
  },
);
watch(
  () => props.options.map((option) => option.value).join("\0"),
  () => {
    open.value = false;
  },
);
onMounted(() => {
  document.addEventListener("pointerdown", outside);
  window.addEventListener("resize", placeMenu);
  window.addEventListener("scroll", scrolled, true);
  window.visualViewport?.addEventListener("resize", placeMenu);
});
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", outside);
  window.removeEventListener("resize", placeMenu);
  window.removeEventListener("scroll", scrolled, true);
  window.visualViewport?.removeEventListener("resize", placeMenu);
});
</script>

<template>
  <div ref="root" class="app-select" :class="{ compact }">
    <button
      ref="trigger"
      :id="id"
      class="app-select-trigger"
      type="button"
      role="combobox"
      :aria-label="label"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="menuId"
      :aria-activedescendant="
        open ? `${menuId}-option-${activeIndex}` : undefined
      "
      :disabled="disabled"
      @click="open ? (open = false) : show()"
      @keydown="keydown"
    >
      <span>{{ selected?.label || "请选择" }}</span
      ><ChevronDown :size="16" aria-hidden="true" />
    </button>
    <ul
      v-if="open"
      ref="menu"
      :id="menuId"
      class="app-select-options"
      :class="{ upward }"
      :style="{ maxHeight: `${maxHeight}px` }"
      role="listbox"
      :aria-label="label"
    >
      <li
        v-for="(option, index) in options"
        :id="`${menuId}-option-${index}`"
        :key="option.value"
        role="option"
        :aria-label="option.label"
        :aria-selected="option.value === modelValue"
        :class="{ highlighted: index === activeIndex }"
        @mousedown.prevent
        @click="choose(index)"
      >
        <span>{{ option.label }}</span
        ><Check
          v-if="option.value === modelValue"
          :size="16"
          aria-hidden="true"
        />
      </li>
    </ul>
  </div>
</template>

<style scoped>
.app-select {
  position: relative;
  min-width: 0;
  width: 100%;
}
.app-select-trigger,
.app-select-options > li {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-width: 0;
  min-height: 44px;
  color: var(--ink);
  font: inherit;
  font-size: calc(13px * var(--ui-font-scale, 1));
  text-align: left;
}
.app-select-trigger {
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
  cursor: pointer;
}
.app-select-trigger > span,
.app-select-options > li > span {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.app-select-trigger > svg,
.app-select-options > li > svg {
  flex-shrink: 0;
  color: var(--muted);
}
.app-select-trigger[aria-expanded="true"] > svg {
  transform: rotate(180deg);
}
.app-select-trigger:disabled {
  opacity: 0.6;
  cursor: default;
}
.app-select-trigger:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.app-select-options {
  position: absolute;
  z-index: 5;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  margin: 0;
  padding: 5px;
  overflow-y: auto;
  overscroll-behavior: contain;
  list-style: none;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
  box-shadow: 0 8px 24px rgb(0 0 0 / 10%);
}
.app-select-options.upward {
  top: auto;
  bottom: calc(100% + 6px);
}
.app-select-options > li {
  padding: 9px 10px;
  border-radius: 9px;
  cursor: pointer;
}
.app-select.compact .app-select-trigger {
  min-height: 28px;
  padding: 4px 7px;
  gap: 4px;
  border-radius: 6px;
  font-size: 11px;
}
.app-select.compact .app-select-trigger > svg {
  width: 13px;
  height: 13px;
}
.app-select.compact .app-select-options {
  padding: 4px;
  border-radius: 9px;
  box-shadow: 0 6px 18px rgb(0 0 0 / 12%);
}
.app-select.compact .app-select-options > li {
  min-height: 30px;
  padding: 4px 7px;
  border-radius: 5px;
  font-size: 11px;
}
.app-select-options > li:hover,
.app-select-options > li.highlighted {
  background: var(--soft);
}
.app-select-options > li > svg {
  color: var(--accent);
}
</style>
