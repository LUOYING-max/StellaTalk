<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import AppDialog from "./AppDialog.vue";
import { authState } from "../core/auth/session";
import { unlockExistingAdminSession } from "../admin/session";

const open = ref(false);
const key = ref("");
const keyInput = ref<HTMLInputElement>();
const busy = ref(false);
const pasting = ref(false);
const error = ref("");
let clicks = 0;
let lastClickAt = 0;
let request: AbortController | undefined;
let pasteVersion = 0;
function reveal() {
  const now = Date.now();
  clicks = now - lastClickAt > 2000 ? 1 : clicks + 1;
  lastClickAt = now;
  if (clicks < 5) return;
  clicks = 0;
  pasteVersion++;
  pasting.value = false;
  key.value = "";
  error.value = "";
  open.value = true;
}
function close() {
  pasteVersion++;
  pasting.value = false;
  request?.abort();
  open.value = false;
  key.value = "";
  busy.value = false;
  error.value = "";
}
async function pasteKey() {
  if (busy.value || pasting.value) return;
  const version = ++pasteVersion;
  pasting.value = true;
  error.value = "";
  try {
    if (!navigator.clipboard?.readText)
      throw new Error("Clipboard unavailable");
    const value = (await navigator.clipboard.readText()).trim();
    if (version !== pasteVersion || !open.value) return;
    if (!value) {
      error.value = "剪贴板中没有文本，请先复制管理员密钥。";
    } else if (new TextEncoder().encode(value).length > 72) {
      error.value = "剪贴板内容过长，请只复制管理员密钥。";
    } else {
      key.value = value;
    }
  } catch {
    if (version !== pasteVersion || !open.value) return;
    error.value = "无法直接读取剪贴板，请长按输入框并选择「粘贴」。";
    keyInput.value?.focus({ preventScroll: true });
  } finally {
    if (version === pasteVersion) pasting.value = false;
  }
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
        <label for="admin-entry-key">管理员密钥</label>
        <div class="admin-key-input">
          <input
            id="admin-entry-key"
            ref="keyInput"
            v-model="key"
            type="password"
            autocomplete="off"
            maxlength="72"
            placeholder="输入独立管理员密钥"
            required
            :disabled="busy"
            @contextmenu.stop
            @paste.stop
          />
          <button
            type="button"
            class="btn small"
            :disabled="busy || pasting"
            @click="pasteKey"
          >
            {{ pasting ? "读取中…" : "粘贴" }}
          </button>
        </div>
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
.admin-key-input {
  display: flex;
  align-items: stretch;
  gap: 8px;
}
.admin-key-input input {
  flex: 1;
  min-width: 0;
  -webkit-user-select: text;
  user-select: text;
  -webkit-touch-callout: default;
}
.admin-key-input .btn {
  flex-shrink: 0;
  min-width: 56px;
  min-height: 44px;
  color: var(--accent);
}
</style>
