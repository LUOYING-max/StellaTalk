<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import AppDialog from "./AppDialog.vue";
import { authState } from "../core/auth/session";
import { unlockExistingAdminSession } from "../admin/session";

const open = ref(false);
const key = ref("");
const busy = ref(false);
const error = ref("");
let clicks = 0;
let lastClickAt = 0;
let request: AbortController | undefined;
function reveal() {
  const now = Date.now();
  clicks = now - lastClickAt > 2000 ? 1 : clicks + 1;
  lastClickAt = now;
  if (clicks < 5) return;
  clicks = 0;
  key.value = "";
  error.value = "";
  open.value = true;
}
function close() {
  request?.abort();
  open.value = false;
  key.value = "";
  busy.value = false;
  error.value = "";
}
async function unlock() {
  if (busy.value) return;
  const accessToken = authState.accessToken;
  if (!accessToken || authState.status !== "authenticated") {
    error.value = "请先登录软件账号。";
    return;
  }
  const current = new AbortController();
  request?.abort();
  request = current;
  busy.value = true;
  error.value = "";
  const secret = key.value;
  key.value = "";
  try {
    const returnPath =
      window.location.pathname + window.location.search + window.location.hash;
    await unlockExistingAdminSession(
      accessToken,
      secret,
      current.signal,
      returnPath,
    );
    if (current.signal.aborted || authState.accessToken !== accessToken) return;
    window.location.assign("/admin.html#/dashboard");
  } catch (cause) {
    if (!current.signal.aborted)
      error.value =
        cause instanceof Error ? cause.message : "验证失败，请重试。";
  } finally {
    if (request === current) busy.value = false;
  }
}
watch(() => authState.accessToken, close);
onBeforeUnmount(() => request?.abort());
</script>

<template>
  <button type="button" class="admin-entry-trigger help-text" @click="reveal">
    <slot />
  </button>
  <AppDialog v-if="open" title="管理员验证" compact @close="close">
    <form
      id="admin-unlock-form"
      class="admin-unlock-form"
      @submit.prevent="unlock"
    >
      <div class="field">
        <label for="admin-entry-key">管理员密钥</label
        ><input
          id="admin-entry-key"
          v-model="key"
          type="password"
          autocomplete="off"
          maxlength="72"
          placeholder="输入独立管理员密钥"
          required
          :disabled="busy"
        />
      </div>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    </form>
    <template #footer
      ><button type="button" class="btn" @click="close">取消</button
      ><button
        type="submit"
        form="admin-unlock-form"
        class="btn primary"
        :disabled="busy"
      >
        {{ busy ? "验证中…" : "进入后台" }}
      </button></template
    >
  </AppDialog>
</template>

<style scoped>
.admin-entry-trigger {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  text-align: left;
  line-height: inherit;
  cursor: default;
}
.admin-entry-trigger:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 4px;
  border-radius: 4px;
}
.admin-unlock-form {
  display: grid;
  gap: 14px;
}
</style>
