<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, useId } from "vue";
import { X } from "lucide-vue-next";
const props = withDefaults(
  defineProps<{
    title: string;
    dismissible?: boolean;
    zIndex?: number;
    compact?: boolean;
    centered?: boolean;
    variant?: "default" | "settings";
  }>(),
  {
    dismissible: true,
    zIndex: undefined,
    compact: false,
    centered: false,
    variant: "default",
  },
);
const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLElement>();
const titleId = useId();
const prior = document.activeElement as HTMLElement | null;
function onKey(event: KeyboardEvent) {
  if (event.key === "Escape" && props.dismissible) emit("close");
  if (event.key !== "Tab" || !panel.value) return;
  const focusable = [
    ...panel.value.querySelectorAll<HTMLElement>(
      "button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],summary,video[controls]",
    ),
  ].filter((el) => el.offsetParent !== null);
  const first = focusable[0],
    last = focusable.at(-1);
  if (
    event.shiftKey &&
    (document.activeElement === first || document.activeElement === panel.value)
  ) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}
onMounted(async () => {
  document.addEventListener("keydown", onKey);
  await nextTick();
  // Keep the entire compact editor visible until the user chooses a field.
  if (props.compact) {
    panel.value?.focus();
    return;
  }
  panel.value
    ?.querySelector<HTMLElement>("input,textarea,select,button")
    ?.focus();
});
onUnmounted(() => {
  document.removeEventListener("keydown", onKey);
  prior?.focus();
});
</script>
<template>
  <Teleport to="body"
    ><div
      class="dialog-backdrop"
      :class="{
        'compact-backdrop': compact,
        'centered-backdrop': centered,
        'settings-backdrop': variant === 'settings',
      }"
      :style="{ zIndex }"
      @click.self="dismissible && emit('close')"
    >
      <section
        ref="panel"
        class="dialog"
        :class="{
          'dialog-compact': compact,
          'dialog-settings': variant === 'settings',
        }"
        tabindex="-1"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
      >
        <header class="dialog-header">
          <h2 :id="titleId">{{ title }}</h2>
          <button class="btn icon" aria-label="关闭弹窗" @click="emit('close')">
            <X :size="19" />
          </button>
        </header>
        <div class="dialog-body"><slot /></div>
        <footer v-if="$slots.footer" class="dialog-footer">
          <slot name="footer" />
        </footer>
      </section></div
  ></Teleport>
</template>

<style scoped>
.centered-backdrop {
  align-items: center;
}
.dialog-compact {
  width: 520px;
  max-height: min(88dvh, calc(var(--app-height, 100dvh) - 40px));
  border-radius: 28px;
  overflow: hidden;
  outline: none;
}
.dialog-compact .dialog-header {
  padding: 16px 20px 12px;
  flex-shrink: 0;
}
.dialog-compact .dialog-header h2 {
  font-size: calc(18px * var(--ui-font-scale, 1));
  font-weight: 600;
}
.dialog-compact .dialog-header > button {
  min-width: 44px;
  min-height: 44px;
}
.dialog-compact .dialog-body {
  min-height: 0;
  padding: 0 20px 20px;
  overscroll-behavior: contain;
  scroll-padding-block: 16px;
}
.dialog-compact .dialog-footer {
  flex-shrink: 0;
  padding: 12px 20px;
  background: var(--panel);
}
.dialog-compact .dialog-footer :deep(.btn) {
  min-height: 44px;
  min-width: 76px;
}
.dialog-compact .dialog-footer :deep(.primary) {
  flex: 1;
}
.dialog-compact :deep(.form-grid) {
  grid-template-columns: minmax(0, 1fr);
  gap: 18px;
}
.dialog-compact :deep(.field > label) {
  font-size: calc(13px * var(--ui-font-scale, 1));
}
.dialog-compact :deep(.field input:not([type="checkbox"]):not([type="radio"])),
.dialog-compact :deep(.field select) {
  min-height: 44px;
}
.dialog-compact :deep(summary) {
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  list-style: none;
  cursor: pointer;
}
.dialog-compact :deep(summary::-webkit-details-marker) {
  display: none;
}
.dialog-compact :deep(summary::after) {
  content: "";
  flex-shrink: 0;
  width: 7px;
  height: 7px;
  margin-right: 3px;
  border-right: 1.5px solid var(--muted);
  border-bottom: 1.5px solid var(--muted);
  transform: rotate(45deg);
}
.dialog-compact :deep(details[open] > summary::after) {
  transform: rotate(225deg);
}
.dialog-compact :deep(summary:focus-visible),
.dialog-compact :deep(button:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.dialog-settings {
  width: 500px;
  border-radius: 20px;
}
.dialog-settings .dialog-header {
  padding: 10px 16px;
  border-bottom: 1px solid var(--line);
}
.dialog-settings .dialog-header h2 {
  font-size: calc(17px * var(--ui-font-scale, 1));
}
.dialog-settings .dialog-body {
  padding: 16px;
  background: color-mix(in srgb, var(--soft) 70%, var(--panel));
}
.dialog-settings .dialog-footer {
  gap: 12px;
}
.dialog-settings .dialog-footer :deep(.btn) {
  border-radius: 10px;
}
@media (max-width: 720px) {
  .compact-backdrop {
    padding: 8px;
  }
  .dialog-compact {
    max-height: calc(var(--app-height, 100dvh) - 16px);
    border-radius: 18px;
  }
  .dialog-compact .dialog-header {
    padding: 12px 16px 8px;
  }
  .dialog-compact .dialog-body {
    padding: 0 16px 16px;
  }
  .dialog-compact .dialog-footer {
    padding: 12px 16px max(12px, env(safe-area-inset-bottom));
  }
  .settings-backdrop {
    padding: 0;
  }
  .dialog-settings {
    width: 100%;
    height: var(--app-height, 100dvh);
    max-height: var(--app-height, 100dvh);
    border: 0;
    border-radius: 0;
  }
  .dialog-settings .dialog-header {
    padding: max(6px, env(safe-area-inset-top)) 12px 6px 18px;
  }
  .dialog-settings .dialog-body {
    flex: 1;
    padding: 14px 12px;
  }
  .dialog-settings .dialog-footer {
    padding: 12px 16px max(12px, env(safe-area-inset-bottom));
  }
}
</style>
