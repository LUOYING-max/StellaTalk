<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import type { PluginListenerHandle } from "@capacitor/core";
import { CheckCircle2, Download, LoaderCircle, ShieldAlert } from "lucide-vue-next";
import AppDialog from "./AppDialog.vue";
import { checkForUpdate, type UpdateCheck } from "../core/app/update";
import { requestedUpdate } from "../core/app/update-prompt";
import {
  apkFileName,
  beginApkUpdate,
  cancelApkUpdate,
  isInAppUpdateSupported,
  onAppUpdaterEvent,
  openInstallPermissionSettings,
  readUpdaterStatus,
} from "../core/platform/app-updater";

type Phase = "idle" | "permission" | "downloading" | "installing" | "error";

const visible = ref(false);
const update = ref<UpdateCheck>();
const phase = ref<Phase>("idle");
const percent = ref(0);
const message = ref("");

let handles: PluginListenerHandle[] = [];
let detectTimer: ReturnType<typeof setTimeout> | undefined;
let disposed = false;
let checking = false;
let offered = false;
let lastAttempt = 0;
const CHECK_RETRY_MS = 15_000;

const progressVisible = computed(
  () => phase.value === "downloading" || phase.value === "installing",
);
const busy = computed(
  () => phase.value === "downloading" || phase.value === "installing",
);
const notes = computed(() =>
  (update.value?.releaseNotes || "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-•·]\s*/, "").trim())
    .filter(Boolean)
    .slice(0, 12),
);

onMounted(() => {
  // Never let an update check disturb or delay the first screen.
  if (!isInAppUpdateSupported()) return;
  scheduleCheck(600);
  window.addEventListener("online", retryCheck);
  document.addEventListener("visibilitychange", onVisibilityChange);
});

onUnmounted(() => {
  disposed = true;
  clearTimeout(detectTimer);
  window.removeEventListener("online", retryCheck);
  document.removeEventListener("visibilitychange", onVisibilityChange);
  void teardown();
});

// The settings page can hand the same release to this global card.
watch(requestedUpdate, (result) => {
  requestedUpdate.value = null;
  if (result) void showUpdate(result, true);
});

function retryCheck() {
  scheduleCheck(300);
}

function onVisibilityChange() {
  if (document.visibilityState === "visible") scheduleCheck(300);
}

function scheduleCheck(delay: number) {
  if (disposed || visible.value || offered) return;
  clearTimeout(detectTimer);
  detectTimer = setTimeout(() => void detectUpdate(), delay);
}

async function detectUpdate() {
  if (disposed || checking || visible.value || offered) return;
  if (lastAttempt && Date.now() - lastAttempt < CHECK_RETRY_MS) return;
  checking = true;
  lastAttempt = Date.now();
  try {
    await showUpdate(await checkForUpdate());
  } catch {
    // A failed check is silent; online/foreground events and the settings
    // page provide retries instead of disturbing the current screen.
  } finally {
    checking = false;
  }
}

async function showUpdate(result: UpdateCheck, force = false) {
  if (
    disposed ||
    (!force && offered) ||
    !result.updateAvailable ||
    !result.downloadUrl
  )
    return;
  offered = true;
  update.value = result;
  visible.value = true;
  const status = await readUpdaterStatus().catch(() => undefined);
  if (!disposed && status && !status.canInstall) {
    phase.value = "permission";
    message.value = "系统需要先允许樱绊安装应用，更新才能继续。";
  }
}

async function subscribe() {
  if (handles.length) return;
  handles = await Promise.all([
    onAppUpdaterEvent("progress", ({ percent: value }) => {
      if (typeof value === "number" && Number.isFinite(value))
        percent.value = Math.min(100, Math.max(0, Math.round(value)));
    }),
    onAppUpdaterEvent("completed", () => {
      percent.value = 100;
      phase.value = "installing";
      message.value = "下载完成，正在打开系统安装程序…";
    }),
    onAppUpdaterEvent("failed", ({ message: reason }) => {
      if (phase.value === "downloading" || phase.value === "installing") {
        phase.value = "error";
        message.value = reason || "更新包下载失败，请重试。";
      }
    }),
  ]);
}

async function teardown() {
  const current = handles;
  handles = [];
  await Promise.all(
    current.map((handle) => handle.remove().catch(() => {})),
  );
}

async function startUpdate() {
  const release = update.value;
  if (!release?.downloadUrl || busy.value) return;
  await subscribe();
  phase.value = "downloading";
  percent.value = 0;
  message.value = "";
  try {
    const result = await beginApkUpdate({
      url: release.downloadUrl,
      version: release.latestVersion,
      fileName: apkFileName(release.downloadUrl, release.latestVersion),
    });
    if (result.state === "permissionRequired") {
      phase.value = "permission";
      message.value = "请先允许樱绊安装未知来源应用，然后返回继续更新。";
    }
  } catch (cause) {
    phase.value = "error";
    message.value =
      cause instanceof Error ? cause.message : "无法开始下载更新。";
  }
}

async function openInstallSettings() {
  try {
    await openInstallPermissionSettings();
    message.value = "已打开系统设置，请允许樱绊安装应用后返回这里继续。";
  } catch (cause) {
    message.value =
      cause instanceof Error
        ? cause.message
        : "无法打开系统设置，请手动前往「设置 → 应用 → 樱绊 → 安装未知应用」。";
  }
}

async function cancelDownload() {
  await cancelApkUpdate().catch(() => {});
  phase.value = "idle";
  percent.value = 0;
  message.value = "";
}

function close() {
  if (phase.value === "downloading") void cancelApkUpdate().catch(() => {});
  phase.value = "idle";
  visible.value = false;
}
</script>

<template>
  <AppDialog
    v-if="visible && update"
    title="发现新版本"
    :dismissible="false"
    @close="close"
  >
    <div class="app-update">
      <div class="app-update-head">
        <span class="app-update-icon" aria-hidden="true">
          <Download :size="20" />
        </span>
        <div>
          <strong>樱绊 {{ update.latestVersion }}</strong>
          <p>当前版本 {{ update.currentVersion }}，新版本已经可以安装。</p>
        </div>
      </div>

      <p
        v-if="message"
        class="app-update-message"
        :class="phase"
        role="status"
      >
        <LoaderCircle
          v-if="phase === 'downloading' || phase === 'installing'"
          :size="14"
          class="spin"
        />
        <ShieldAlert v-else-if="phase === 'permission' || phase === 'error'" :size="14" />
        <CheckCircle2 v-else :size="14" />
        <span>{{ message }}</span>
      </p>

      <div v-if="progressVisible" class="app-update-progress">
        <div
          class="app-update-bar"
          role="progressbar"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="percent"
        >
          <i :style="{ width: `${percent}%` }"></i>
        </div>
        <span>{{ percent }}%</span>
      </div>

      <div v-if="notes.length" class="app-update-changelog">
        <strong>本次更新</strong>
        <ul>
          <li v-for="line in notes" :key="line">{{ line }}</li>
        </ul>
      </div>

      <p v-if="update.releaseNotesUrl" class="app-update-notes">
        <a
          :href="update.releaseNotesUrl"
          target="_blank"
          rel="noopener noreferrer"
          >查看本次更新说明</a
        >
      </p>
      <p class="app-update-hint">
        更新包由官方下载地址提供，安装时系统会校验签名；不会清除聊天记录、角色和本地设置。
      </p>
    </div>

    <template #footer>
      <template v-if="phase === 'permission'">
        <button class="btn secondary" @click="openInstallSettings">
          去开启安装权限
        </button>
        <button class="btn primary" @click="startUpdate">我已开启，继续更新</button>
      </template>
      <template v-else-if="phase === 'downloading'">
        <button class="btn" @click="cancelDownload">取消下载</button>
      </template>
      <template v-else-if="phase === 'installing'">
        <button class="btn primary" @click="close">完成</button>
      </template>
      <template v-else-if="phase === 'error'">
        <button class="btn primary" @click="startUpdate">重新下载</button>
      </template>
      <template v-else>
        <button class="btn primary" @click="startUpdate">
          <Download :size="15" />立即更新
        </button>
      </template>
    </template>
  </AppDialog>
</template>
