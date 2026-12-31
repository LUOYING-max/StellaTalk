<script setup lang="ts">
import { LoaderCircle, ServerOff, UsersRound } from "lucide-vue-next";

defineProps<{
  kind: "loading" | "error" | "empty";
  title: string;
  message?: string;
}>();
defineEmits<{ retry: [] }>();
</script>

<template>
  <section
    class="admin-card admin-state"
    :role="kind === 'error' ? 'alert' : 'status'"
    :aria-busy="kind === 'loading'"
  >
    <div class="admin-state-icon">
      <LoaderCircle v-if="kind === 'loading'" class="admin-spin" :size="25" />
      <ServerOff v-else-if="kind === 'error'" :size="25" />
      <UsersRound v-else :size="25" />
    </div>
    <h2>{{ title }}</h2>
    <p v-if="message">{{ message }}</p>
    <button
      v-if="kind === 'error'"
      type="button"
      class="admin-button admin-button-primary"
      @click="$emit('retry')"
    >
      重新加载
    </button>
  </section>
</template>
