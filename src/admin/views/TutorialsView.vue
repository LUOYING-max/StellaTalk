<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { RefreshCw, Upload, Video } from "lucide-vue-next";
import { readTutorial, saveTutorial, uploadTutorial } from "../tutorials";
import {
  TUTORIAL_MAX_BYTES,
  tutorialVideoUrl,
  type ApiTutorial,
} from "../../core/app/tutorial";
import { ACCOUNT_API_ROOT } from "../../core/auth/endpoint";
import AdminState from "../components/AdminState.vue";

const saved = ref<ApiTutorial | null>(null);
const draft = reactive({ title: "", description: "", enabled: false });
const selected = ref<File | null>(null);
const localPreview = ref("");
const loading = ref(false);
const busy = ref(false);
const error = ref("");
const notice = ref("");
const videoFailed = ref(false);
const operation = ref<"upload" | "save" | "">("");
const apiRoot = import.meta.env.VITE_ADMIN_API_BASE_URL || ACCOUNT_API_ROOT;
const previewUrl = computed(
  () =>
    localPreview.value ||
    (saved.value?.enabled
      ? tutorialVideoUrl(saved.value.videoUrl, apiRoot)
      : ""),
);
let alive = true;
let request: AbortController | undefined;
function update(value: ApiTutorial) {
  if (saved.value?.videoUrl !== value.videoUrl) videoFailed.value = false;
  saved.value = value;
  Object.assign(draft, {
    title: value.title,
    description: value.description,
    enabled: value.enabled,
  });
}
async function load() {
  if (busy.value) return;
  request?.abort();
  const current = new AbortController();
  request = current;
  loading.value = true;
  error.value = "";
  try {
    const value = await readTutorial(current.signal);
    if (alive && !current.signal.aborted) update(value);
  } catch (cause) {
    if (alive && !current.signal.aborted)
      error.value =
        cause instanceof Error ? cause.message : "教程设置暂时无法读取。";
  } finally {
    if (request === current) loading.value = false;
  }
}
function choose(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || busy.value) return;
  error.value = "";
  notice.value = "";
  if (
    !/\.(mp4|webm)$/i.test(file.name) ||
    !file.size ||
    file.size > TUTORIAL_MAX_BYTES
  ) {
    error.value = "请选择不超过 100 MiB 的 MP4 或 WebM 视频。";
    return;
  }
  if (localPreview.value) URL.revokeObjectURL(localPreview.value);
  selected.value = file;
  localPreview.value = URL.createObjectURL(file);
  videoFailed.value = false;
}
async function mutate(action: "upload" | "save") {
  if (busy.value || !saved.value || loading.value) return;
  if (action === "upload" && !selected.value) return;
  if (action === "save" && selected.value) {
    error.value = "请先上传所选视频，再保存展示设置。";
    return;
  }
  const current = new AbortController();
  request = current;
  busy.value = true;
  operation.value = action;
  error.value = "";
  notice.value = "";
  try {
    if (action === "upload") {
      const value = await uploadTutorial(
        selected.value!,
        saved.value.revision,
        current.signal,
      );
      if (!alive || current.signal.aborted) return;
      // Upload replaces only the video. Keep unsaved title/display edits in the form.
      saved.value = value;
      selected.value = null;
      notice.value = "视频上传成功。确认标题和展示开关后，点击保存设置。";
    } else {
      const value = await saveTutorial(
        {
          revision: saved.value.revision,
          title: draft.title.trim(),
          description: draft.description.trim(),
          enabled: draft.enabled,
        },
        current.signal,
      );
      if (!alive || current.signal.aborted) return;
      update(value);
      notice.value = value.enabled
        ? "已保存，用户可在 AI 连接页观看教程。"
        : "已保存，用户端教程入口已隐藏。";
    }
  } catch (cause) {
    if (alive && current.signal.aborted)
      notice.value = "操作已取消，请刷新确认当前视频。";
    else if (alive)
      error.value =
        cause instanceof Error ? cause.message : "操作未完成，请刷新后重试。";
  } finally {
    if (alive) {
      busy.value = false;
      operation.value = "";
    }
  }
}
onMounted(load);
onBeforeUnmount(() => {
  alive = false;
  request?.abort();
  if (localPreview.value) URL.revokeObjectURL(localPreview.value);
});
</script>
<template>
  <div class="admin-page admin-tutorial-page" :aria-busy="loading || busy">
    <header class="admin-page-heading">
      <div>
        <p class="admin-eyebrow">使用引导</p>
        <h1>教程视频</h1>
      </div>
      <button
        class="admin-icon-button"
        type="button"
        aria-label="刷新教程设置"
        :disabled="loading || busy"
        @click="load"
      >
        <RefreshCw :size="20" />
      </button>
    </header>
    <AdminState
      v-if="loading && !saved"
      kind="loading"
      title="正在读取教程设置"
    />
    <div v-if="error" class="admin-alert" role="alert">{{ error }}</div>
    <p v-if="notice" class="admin-tutorial-notice" role="status">
      {{ notice }}
    </p>
    <template v-if="saved">
      <section class="admin-card">
        <header class="admin-card-heading">
          <h2><Video :size="20" />API 配置教学视频</h2>
        </header>
        <p class="admin-muted">
          在软件的「AI
          连接」页面展示，帮助用户创建密钥、填写服务地址和选择模型。
        </p>
        <video
          v-if="previewUrl && !videoFailed"
          class="admin-tutorial-video"
          :src="previewUrl"
          controls
          playsinline
          preload="metadata"
          aria-label="教程视频预览"
          @error="videoFailed = true"
        />
        <p v-if="videoFailed" class="admin-alert" role="alert">
          当前视频无法预览，请确认格式及网络。建议上传 H.264 编码的 MP4 视频。
        </p>
        <p v-else-if="!previewUrl" class="admin-muted">
          {{
            saved.videoUrl
              ? "已有视频。开启展示并保存后可在线预览，也可选择新视频更换。"
              : "尚未上传视频，用户端暂不显示教程入口。"
          }}
        </p>
        <div class="admin-tutorial-upload">
          <label class="admin-button"
            ><input
              type="file"
              accept="video/mp4,video/webm,.mp4,.webm"
              :disabled="busy || loading"
              @change="choose"
            /><Upload :size="16" />选择视频</label
          >
          <button
            class="admin-button admin-button-primary"
            type="button"
            :disabled="!selected || busy || loading"
            @click="mutate('upload')"
          >
            {{ operation === "upload" ? "正在上传，请稍候…" : "上传视频" }}
          </button>
          <button
            v-if="operation === 'upload'"
            class="admin-button"
            type="button"
            @click="request?.abort()"
          >
            取消上传
          </button>
        </div>
        <p class="admin-muted">
          {{
            selected
              ? `待上传：${selected.name}（${(selected.size / 1024 / 1024).toFixed(1)} MiB）`
              : saved.videoUrl
                ? `已上传：${(saved.byteSize / 1024 / 1024).toFixed(1)} MiB`
                : "支持 MP4、WebM，最大 100 MiB。"
          }}
        </p>
      </section>
      <form
        class="admin-card admin-tutorial-form"
        @submit.prevent="mutate('save')"
      >
        <div class="admin-form-field">
          <label for="tutorial-title">教程标题</label
          ><input
            id="tutorial-title"
            v-model="draft.title"
            required
            maxlength="80"
            :disabled="busy || loading"
          />
        </div>
        <div class="admin-form-field">
          <label for="tutorial-description">教程说明</label
          ><textarea
            id="tutorial-description"
            v-model="draft.description"
            maxlength="1000"
            rows="3"
            :disabled="busy || loading"
          />
        </div>
        <label class="admin-tutorial-toggle"
          ><input
            v-model="draft.enabled"
            type="checkbox"
            :disabled="!saved.videoUrl || busy || loading"
          />在 AI 连接页显示配置教程</label
        >
        <button
          class="admin-button admin-button-primary"
          type="submit"
          :disabled="busy || loading || !!selected"
        >
          {{ operation === "save" ? "正在保存…" : "保存设置" }}
        </button>
      </form>
    </template>
  </div>
</template>
<style scoped>
.admin-tutorial-upload {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 18px;
}
.admin-tutorial-upload label {
  position: relative;
  overflow: hidden;
}
.admin-tutorial-upload input[type="file"] {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
  width: 100%;
}
.admin-tutorial-video {
  display: block;
  width: 100%;
  max-height: 460px;
  background: #101114;
  border-radius: 14px;
  margin-top: 16px;
}
.admin-tutorial-form {
  display: grid;
  gap: 18px;
}
.admin-tutorial-form > button {
  justify-self: start;
}
.admin-tutorial-toggle {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
}
.admin-tutorial-toggle input {
  width: 18px;
  height: 18px;
}
.admin-tutorial-notice {
  color: var(--admin-text, currentColor);
  font-size: 14px;
}
</style>
