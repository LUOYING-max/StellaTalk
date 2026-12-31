<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from "vue";
import type { PluginListenerHandle } from "@capacitor/core";
import { Download, LoaderCircle } from "lucide-vue-next";
import AdminDialog from "./AdminDialog.vue";
import {
  adminUpdateRequest,
  adminUpdateChecking,
  adminUpdateMessage,
  checkAdminUpdate,
  type AdminUpdateCheck,
} from "../update";
import {
  beginApkUpdate,
  cancelApkUpdate,
  isInAppUpdateSupported,
  onAppUpdaterEvent,
  openInstallPermissionSettings,
} from "../../core/platform/app-updater";

const update = ref<AdminUpdateCheck>();
const phase = ref<
  "idle" | "permission" | "downloading" | "installing" | "error"
>("idle");
const message = ref("");
const percent = ref(0);
let disposed = false;
let controller: AbortController | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let lastCheck = 0;
let offeredCode = 0;
let handles: PluginListenerHandle[] = [];
let starting = false;

function schedule(delay = 600) {
  clearTimeout(timer);
  if (!disposed && !document.hidden && !update.value)
    timer = setTimeout(() => void check(), delay);
}
function resume() {
  if (!document.hidden) schedule();
}
async function check(manual = false) {
  if (disposed || adminUpdateChecking.value || !isInAppUpdateSupported())
    return;
  if (update.value || starting) return;
  if (!manual && lastCheck && Date.now() - lastCheck < 60_000) {
    schedule(60_000 - (Date.now() - lastCheck));
    return;
  }
  adminUpdateChecking.value = true;
  adminUpdateMessage.value = "";
  controller = new AbortController();
  lastCheck = Date.now();
  try {
    const result = await checkAdminUpdate(controller.signal);
    if (disposed) return;
    if (
      result.updateAvailable &&
      (manual || result.release.versionCode !== offeredCode)
    ) {
      offeredCode = result.release.versionCode;
      update.value = result;
      phase.value = "idle";
      message.value = "";
    } else if (manual) adminUpdateMessage.value = "当前已是最新管理端版本。";
  } catch (cause) {
    if (!disposed && manual)
      adminUpdateMessage.value =
        cause instanceof Error ? cause.message : "检查更新失败，请重试。";
  } finally {
    adminUpdateChecking.value = false;
    schedule(5 * 60_000);
  }
}
watch(adminUpdateRequest, () => void check(true));

async function subscribe() {
  if (handles.length) return;
  const pending: PluginListenerHandle[] = [];
  try {
    pending.push(
      await onAppUpdaterEvent("progress", (event) => {
        if (phase.value === "downloading" && Number.isFinite(event.percent))
          percent.value = Math.max(
            0,
            Math.min(100, Math.round(event.percent!)),
          );
      }),
    );
    pending.push(
      await onAppUpdaterEvent("completed", () => {
        if (phase.value !== "downloading") return;
        percent.value = 100;
        phase.value = "installing";
        message.value = "安装包校验通过，请在系统安装界面完成更新。";
      }),
    );
    pending.push(
      await onAppUpdaterEvent("failed", (event) => {
        if (phase.value !== "downloading" && phase.value !== "installing")
          return;
        phase.value = "error";
        message.value = event.message || "安装包下载或校验失败，请重新下载。";
      }),
    );
    if (disposed) await Promise.all(pending.map((handle) => handle.remove()));
    else handles = pending;
  } catch (cause) {
    await Promise.all(pending.map((handle) => handle.remove().catch(() => {})));
    throw cause;
  }
}
async function start() {
  const release = update.value?.release;
  if (!release || starting || phase.value === "downloading") return;
  starting = true;
  try {
    await subscribe();
    if (disposed) return;
    phase.value = "downloading";
    percent.value = 0;
    message.value = "正在下载安装包…";
    const result = await beginApkUpdate({
      url: release.downloadUrl,
      version: release.version,
      versionCode: release.versionCode,
      packageName: release.packageName,
      sha256: release.sha256,
      fileName: `stellatalk-admin-${release.version}-${release.versionCode}.apk`,
    });
    if (!disposed && result.state === "permissionRequired") {
      phase.value = "permission";
      message.value = "请允许管理端安装未知应用，再返回继续更新。";
    }
  } catch (cause) {
    if (!disposed) {
      phase.value = "error";
      message.value =
        cause instanceof Error ? cause.message : "无法下载更新，请重试。";
    }
  } finally {
    starting = false;
  }
}
async function permission() {
  try {
    await openInstallPermissionSettings();
  } catch {
    message.value = "无法打开系统设置，请前往应用设置允许安装未知应用。";
  }
}
async function cancel() {
  try {
    await cancelApkUpdate();
    phase.value = "idle";
    message.value = "下载已取消，可稍后重试。";
  } catch {
    message.value = "取消下载失败，请重试。";
  }
}
function close() {
  if (starting || phase.value === "downloading") return;
  update.value = undefined;
  schedule(5 * 60_000);
}
onMounted(() => {
  if (!isInAppUpdateSupported()) return;
  schedule();
  window.addEventListener("online", resume);
  document.addEventListener("visibilitychange", resume);
});
onBeforeUnmount(() => {
  disposed = true;
  controller?.abort();
  clearTimeout(timer);
  window.removeEventListener("online", resume);
  document.removeEventListener("visibilitychange", resume);
  for (const handle of handles) void handle.remove().catch(() => {});
  if (phase.value === "downloading") void cancelApkUpdate().catch(() => {});
});
</script>

<template>
  <AdminDialog
    v-if="update"
    title="管理端有新版本"
    :busy="phase === 'downloading'"
    @close="close"
  >
    <div class="admin-update-summary">
      <Download :size="28" />
      <div>
        <strong>樱绊管理端 {{ update.release.version }}</strong>
        <p>当前版本 {{ update.currentVersion }} · 新版本已可安装</p>
      </div>
    </div>
    <p v-if="update.release.releaseNotes" class="admin-update-notes">
      {{ update.release.releaseNotes }}
    </p>
    <p
      v-if="message"
      role="status"
      :class="{ 'admin-alert': phase === 'error' }"
    >
      {{ message }}
    </p>
    <div v-if="phase === 'downloading'" class="admin-update-progress">
      <LoaderCircle :size="18" class="admin-spin" />
      <progress :value="percent" max="100" aria-label="安装包下载进度" /><span
        >{{ percent }}%</span
      >
    </div>
    <p class="admin-card-note">更新将保留管理端设置和登录信息。</p>
    <template #footer>
      <button
        v-if="phase === 'downloading'"
        class="admin-button"
        @click="cancel"
      >
        取消下载
      </button>
      <template v-else-if="phase === 'installing'">
        <button class="admin-button" @click="close">关闭</button>
        <button class="admin-button admin-button-primary" @click="start">
          重新安装
        </button>
      </template>
      <template v-else>
        <button class="admin-button" @click="close">稍后提醒</button>
        <button
          v-if="phase === 'permission'"
          class="admin-button"
          @click="permission"
        >
          开启安装权限
        </button>
        <button class="admin-button admin-button-primary" @click="start">
          {{
            phase === "permission"
              ? "继续更新"
              : phase === "error"
                ? "重新下载"
                : "立即更新"
          }}
        </button>
      </template>
    </template>
  </AdminDialog>
</template>
