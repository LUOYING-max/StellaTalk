<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from "vue";
import { X } from "lucide-vue-next";
const props = withDefaults(
  defineProps<{ title: string; dismissible?: boolean; zIndex?: number }>(),
  { dismissible: true, zIndex: undefined },
);
const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLElement>();
const prior = document.activeElement as HTMLElement | null;
function onKey(event: KeyboardEvent) {
  if (event.key === "Escape" && props.dismissible) emit("close");
  if (event.key !== "Tab" || !panel.value) return;
  const focusable = [
    ...panel.value.querySelectorAll<HTMLElement>(
      "button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],summary",
    ),
  ].filter((el) => el.offsetParent !== null);
  const first = focusable[0],
    last = focusable.at(-1);
  if (event.shiftKey && document.activeElement === first) {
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
      :style="{ zIndex }"
      @click.self="dismissible && emit('close')"
    >
      <section
        ref="panel"
        class="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
      >
        <header class="dialog-header">
          <h2 id="dialog-title">{{ title }}</h2>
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
