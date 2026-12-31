<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { Camera, ScanLine } from "lucide-vue-next";
import AppDialog from "./AppDialog.vue";
import {
  createQrScanner,
  type QrScanner,
  type QrScannerState,
} from "../core/platform/qr-scanner";

const props = withDefaults(
  defineProps<{ open: boolean; preview?: boolean }>(),
  { preview: false },
);
const emit = defineEmits<{ scan: [raw: string]; close: []; manual: [] }>();
const video = ref<HTMLVideoElement>();
const state = ref<QrScannerState>("idle");
const error = ref("");
let scanner: QrScanner | undefined;
const busy = computed(() => state.value === "requesting");
const scanning = computed(() => state.value === "scanning");
const hint = computed(() => {
  if (props.preview) return "演示模式下不使用相机";
  if (error.value) return error.value;
  if (busy.value) return "正在等待相机授权…";
  if (scanning.value) return "将主机二维码放入框内";
  if (state.value === "scanned") return "已识别二维码";
  return "扫描远程主机上显示的二维码";
});

function disposeScanner() {
  scanner?.dispose();
  scanner = undefined;
  state.value = "idle";
}

function start() {
  if (
    props.preview ||
    !props.open ||
    !video.value ||
    busy.value ||
    scanning.value
  )
    return;
  error.value = "";
  scanner ??= createQrScanner({
    video: video.value,
    onScan: (raw) => emit("scan", raw),
    onError: (failure) => {
      error.value = failure.message;
    },
    onStateChange: (value) => {
      state.value = value;
    },
  });
  void scanner.start();
}

function close() {
  disposeScanner();
  emit("close");
}

function manual() {
  disposeScanner();
  emit("manual");
}

watch(
  () => [props.open, props.preview],
  () => {
    disposeScanner();
    state.value = "idle";
    error.value = "";
  },
  { flush: "sync" },
);
onBeforeUnmount(disposeScanner);
</script>

<template>
  <AppDialog v-if="open" title="扫描主机二维码" compact @close="close">
    <div class="qr-scanner">
      <div
        class="qr-camera"
        :class="{ 'is-scanning': scanning }"
        :aria-busy="busy"
      >
        <video
          ref="video"
          muted
          playsinline
          aria-label="相机预览"
          :class="{ 'is-visible': scanning }"
        />
        <div v-if="!scanning" class="qr-camera-placeholder" aria-hidden="true">
          <ScanLine :size="42" :stroke-width="1.25" />
        </div>
        <div class="qr-scan-frame" aria-hidden="true">
          <span /><span /><span /><span />
        </div>
      </div>
      <p
        class="qr-hint"
        :class="{ 'has-error': error }"
        :role="error ? 'alert' : 'status'"
        aria-live="polite"
      >
        {{ hint }}
      </p>
      <p class="qr-privacy">相机画面仅在本机识别</p>
      <button
        v-if="!scanning"
        type="button"
        class="btn primary qr-start"
        :disabled="busy || preview"
        @click="start"
      >
        <Camera :size="17" />{{
          busy ? "等待授权…" : state === "idle" ? "开启相机" : "重新扫描"
        }}
      </button>
    </div>
    <template #footer>
      <button type="button" class="btn secondary" @click="manual">
        手动输入
      </button>
      <button type="button" class="btn secondary" @click="close">取消</button>
    </template>
  </AppDialog>
</template>

<style scoped>
.qr-scanner {
  display: grid;
  justify-items: center;
  gap: 10px;
}
.qr-camera {
  position: relative;
  width: min(100%, 360px);
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: 22px;
  background: color-mix(in srgb, var(--panel) 84%, var(--ink) 16%);
}
.qr-camera video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0;
}
.qr-camera video.is-visible {
  opacity: 1;
}
.qr-camera-placeholder {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: var(--muted);
}
.qr-scan-frame {
  position: absolute;
  inset: 16%;
  pointer-events: none;
}
.qr-scan-frame span {
  position: absolute;
  width: 23px;
  height: 23px;
  border: solid var(--accent);
  border-width: 0;
}
.is-scanning .qr-scan-frame span {
  border-color: #fff;
  filter: drop-shadow(0 1px 3px #0006);
}
.qr-scan-frame span:nth-child(1) {
  top: 0;
  left: 0;
  border-top-width: 3px;
  border-left-width: 3px;
  border-top-left-radius: 9px;
}
.qr-scan-frame span:nth-child(2) {
  top: 0;
  right: 0;
  border-top-width: 3px;
  border-right-width: 3px;
  border-top-right-radius: 9px;
}
.qr-scan-frame span:nth-child(3) {
  bottom: 0;
  left: 0;
  border-bottom-width: 3px;
  border-left-width: 3px;
  border-bottom-left-radius: 9px;
}
.qr-scan-frame span:nth-child(4) {
  bottom: 0;
  right: 0;
  border-bottom-width: 3px;
  border-right-width: 3px;
  border-bottom-right-radius: 9px;
}
.qr-hint {
  margin: 4px 0 0;
  color: var(--ink);
  font-size: 14px;
  line-height: 1.6;
  text-align: center;
  overflow-wrap: anywhere;
}
.qr-hint.has-error {
  color: var(--danger, #c84b5d);
}
.qr-privacy {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
}
.qr-start {
  width: min(100%, 360px);
  min-height: 44px;
  margin-top: 6px;
}
@media (max-height: 640px) {
  .qr-camera {
    width: min(100%, 250px);
  }
}
</style>
