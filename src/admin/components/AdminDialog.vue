<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from "vue";
import { X } from "lucide-vue-next";

const props = withDefaults(defineProps<{ title: string; busy?: boolean }>(), {
  busy: false,
});
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
const titleId = useId();
const priorFocus = document.activeElement as HTMLElement | null;

function close() {
  if (!props.busy) emit("close");
}

onMounted(() => {
  dialog.value?.showModal();
});
onBeforeUnmount(() => {
  dialog.value?.close();
  if (priorFocus?.isConnected) priorFocus.focus({ preventScroll: true });
});
</script>

<template>
  <dialog
    ref="dialog"
    class="admin-dialog"
    :aria-labelledby="titleId"
    :aria-busy="busy"
    @cancel.prevent="close"
  >
    <header class="admin-dialog-heading">
      <h2 :id="titleId">{{ title }}</h2>
      <button
        type="button"
        class="admin-icon-button"
        aria-label="关闭弹窗"
        :disabled="busy"
        @click="close"
      >
        <X :size="19" />
      </button>
    </header>
    <div class="admin-dialog-body"><slot /></div>
    <footer v-if="$slots.footer" class="admin-dialog-footer">
      <slot name="footer" />
    </footer>
  </dialog>
</template>
