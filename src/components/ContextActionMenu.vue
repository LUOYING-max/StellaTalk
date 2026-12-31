<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Copy, Pencil, Quote, RotateCw, Trash2 } from "lucide-vue-next";
import type { ContextAction, ContextActionId } from "./context-action-menu";

const props = defineProps<{
  label: string;
  anchor?: HTMLElement;
  actions: readonly ContextAction[];
}>();
const emit = defineEmits<{
  select: [id: ContextActionId];
  close: [];
}>();
const icons = {
  copy: Copy,
  quote: Quote,
  delete: Trash2,
  retry: RotateCw,
  edit: Pencil,
};
const menu = ref<HTMLElement>();
const below = ref(false);
const position = ref<Record<string, string>>({ left: "12px", top: "12px" });

function positionMenu() {
  if (!menu.value || !props.anchor?.isConnected) return;
  const anchor = props.anchor.getBoundingClientRect();
  const bounds = menu.value.getBoundingClientRect();
  const viewport = window.visualViewport;
  const minX = (viewport?.offsetLeft ?? 0) + 12;
  const minY = (viewport?.offsetTop ?? 0) + 12;
  const right =
    (viewport?.offsetLeft ?? 0) + (viewport?.width ?? window.innerWidth) - 12;
  const bottom =
    (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 12;
  const center = anchor.left + anchor.width / 2;
  const left = Math.max(
    minX,
    Math.min(center - bounds.width / 2, right - bounds.width),
  );
  const above = anchor.top - bounds.height - 10;
  below.value = above < minY && bottom - anchor.bottom > anchor.top - minY;
  const top = below.value ? anchor.bottom + 10 : above;
  position.value = {
    left: `${left}px`,
    top: `${Math.max(minY, Math.min(top, bottom - bounds.height))}px`,
    "--context-arrow-left": `${Math.max(18, Math.min(center - left, bounds.width - 18))}px`,
  };
}

function keydown(event: KeyboardEvent) {
  if (event.key === "Escape" || event.key === "Tab") {
    event.preventDefault();
    event.stopPropagation();
    emit("close");
    return;
  }
  const direction = ["ArrowRight", "ArrowDown"].includes(event.key)
    ? 1
    : ["ArrowLeft", "ArrowUp"].includes(event.key)
      ? -1
      : 0;
  if (!direction && event.key !== "Home" && event.key !== "End") return;
  const buttons = [
    ...(menu.value?.querySelectorAll<HTMLButtonElement>(
      "button:not(:disabled)",
    ) ?? []),
  ];
  if (!buttons.length) return;
  event.preventDefault();
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : (index + direction + buttons.length) % buttons.length;
  buttons[next]?.focus({ preventScroll: true });
}

watch([() => props.anchor, () => props.actions], () => {
  void nextTick(positionMenu);
});
onMounted(() => {
  window.addEventListener("resize", positionMenu);
  window.visualViewport?.addEventListener("resize", positionMenu);
  void nextTick(() => {
    positionMenu();
    menu.value
      ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
      ?.focus({ preventScroll: true });
  });
});
onBeforeUnmount(() => {
  window.removeEventListener("resize", positionMenu);
  window.visualViewport?.removeEventListener("resize", positionMenu);
});
</script>

<template>
  <div
    ref="menu"
    class="context-action-menu"
    :class="{ 'menu-below': below }"
    role="menu"
    aria-orientation="horizontal"
    :aria-label="label"
    :style="position"
    @keydown="keydown"
    @contextmenu.prevent
    @selectstart.prevent
  >
    <button
      v-for="action in actions"
      :key="action.id"
      type="button"
      role="menuitem"
      :class="{ 'is-danger': action.danger }"
      :disabled="action.disabled"
      @click="emit('select', action.id)"
    >
      <component
        :is="icons[action.id]"
        :size="15"
        :stroke-width="2"
        aria-hidden="true"
      />
      <span>{{ action.label }}</span>
    </button>
  </div>
</template>

<style scoped>
.context-action-menu {
  position: fixed;
  display: flex;
  width: max-content;
  max-width: calc(100vw - 24px);
  padding: 2px;
  border-radius: 8px;
  color: #f5f5f5;
  background: #4b4d50;
  box-shadow: 0 3px 12px rgb(0 0 0 / 14%);
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
}
.context-action-menu::after {
  position: absolute;
  top: 100%;
  left: var(--context-arrow-left, 50%);
  width: 0;
  height: 0;
  border: 5px solid transparent;
  border-top-color: #4b4d50;
  border-bottom: 0;
  content: "";
  transform: translateX(-50%);
  pointer-events: none;
}
.context-action-menu.menu-below::after {
  top: auto;
  bottom: 100%;
  border-top: 0;
  border-bottom: 5px solid #4b4d50;
}
.context-action-menu button {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-width: 40px;
  min-height: 40px;
  padding: 3px 5px;
  border: 0;
  border-radius: 6px;
  font: inherit;
  font-size: calc(10.5px * var(--ui-font-scale, 1));
  line-height: 1.25;
  white-space: nowrap;
  color: inherit;
  background: transparent;
  touch-action: manipulation;
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
}
.context-action-menu button:hover,
.context-action-menu button:focus-visible {
  background: rgb(255 255 255 / 12%);
}
.context-action-menu button:focus-visible {
  outline: 2px solid rgb(255 255 255 / 60%);
  outline-offset: -3px;
}
.context-action-menu button.is-danger:focus-visible {
  background: rgb(212 66 71 / 25%);
}
.context-action-menu button:disabled {
  opacity: 0.45;
}
</style>
