<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { stickerPacksApi as api } from "../sticker-packs-api";
import type {
  AdminStickerPack,
  AdminStickerPackDetail,
  AdminStickerPackItem,
  AdminStickerPackPage,
} from "../sticker-packs-types";
import { AdminApiError } from "../http";
import { isCoverImage, prepareCover } from "../../core/media/cover";
import AdminDialog from "./AdminDialog.vue";

interface QueuedImage {
  clientId: string;
  file: File;
  name: string;
  tags: string;
  dataUrl: string;
  attempted: boolean;
  status: "pending" | "processing" | "uploading" | "saved" | "error";
  error: string;
}
const props = defineProps<{ expanded?: boolean }>();
const opened = ref(false);
const result = ref<AdminStickerPackPage>();
const query = ref("");
const status = ref("");
const page = ref(0);
const loading = ref(false);
const error = ref("");
const notice = ref("");
const editor = ref(false);
const editorLoading = ref(false);
const detail = ref<AdminStickerPackDetail>();
const editingId = ref("");
const name = ref("");
const description = ref("");
const editorError = ref("");
const conflict = ref(false);
const mutating = ref(false);
const uploading = ref(false);
const queue = ref<QueuedImage[]>([]);
const previews = ref<Record<string, string>>({});
const previewing = ref("");
const confirmation = ref<{
  pack: AdminStickerPack;
  action: "publish" | "withdraw" | "delete";
  item?: AdminStickerPackItem;
}>();
const pages = computed(() =>
  Math.max(1, Math.ceil((result.value?.total || 0) / 24)),
);
const editable = computed(
  () =>
    detail.value?.pack.source !== "builtin" &&
    detail.value?.pack.status !== "published" &&
    !conflict.value,
);
const remaining = computed(
  () => queue.value.filter((entry) => entry.status !== "saved").length,
);
const saved = computed(() => queue.value.length - remaining.value);
const locked = computed(
  () => mutating.value || uploading.value || editorLoading.value,
);
const statusLabel = (value: string) =>
  ({ draft: "草稿", published: "已发布", withdrawn: "已下架" })[value] || value;
const actionLabel = (value: string) =>
  ({ publish: "发布", withdraw: "下架", delete: "删除" })[value] || value;
let alive = true;
let generation = 0;
let paused = false;
let listing: AbortController | undefined;
let reading: AbortController | undefined;
let mutation: AbortController | undefined;
let transfer: AbortController | undefined;
watch(
  () => props.expanded,
  (value) => {
    if (value === undefined) return;
    opened.value = value;
    if (value && !result.value && !loading.value) void load();
  },
);
const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : "操作未完成，请重试。";
function failed(cause: unknown) {
  conflict.value =
    cause instanceof AdminApiError &&
    ["STICKER_CONFLICT", "STICKER_PUBLISHED", "STICKER_NOT_PUBLISHED"].includes(
      cause.code,
    );
  editorError.value = conflict.value
    ? "表情包已被其他管理员修改，请重新加载当前包后再操作。"
    : message(cause);
}
async function load(reset = false) {
  if (reset) page.value = 0;
  listing?.abort();
  const current = new AbortController();
  listing = current;
  loading.value = true;
  error.value = "";
  try {
    const value = await api.list(
      {
        q: query.value.trim(),
        status: status.value,
        page: page.value,
        size: 24,
      },
      current.signal,
    );
    if (!alive || current.signal.aborted) return;
    const last = Math.max(0, Math.ceil(value.total / 24) - 1);
    if (page.value > last) {
      page.value = last;
      void load();
      return;
    }
    result.value = value;
  } catch (cause) {
    if (alive && !current.signal.aborted) error.value = message(cause);
  } finally {
    if (current === listing) loading.value = false;
  }
}
function toggle(event: Event) {
  opened.value = (event.target as HTMLDetailsElement).open;
  if (opened.value && !result.value && !loading.value) void load();
}
function closeEditor() {
  if (mutating.value) return;
  generation++;
  paused = true;
  transfer?.abort();
  reading?.abort();
  editor.value = false;
  queue.value = [];
  previews.value = {};
  uploading.value = false;
  editorLoading.value = false;
  previewing.value = "";
}
async function refreshEditor() {
  const id = detail.value?.pack.id || editingId.value;
  if (!id || locked.value) return;
  reading?.abort();
  const current = new AbortController();
  reading = current;
  const ticket = generation;
  editorLoading.value = true;
  editorError.value = "";
  try {
    const value = await api.get(id, current.signal);
    if (!alive || ticket !== generation || current.signal.aborted) return;
    detail.value = value;
    name.value = value.pack.name;
    description.value = value.pack.description;
    conflict.value = false;
  } catch (cause) {
    if (alive && ticket === generation && !current.signal.aborted)
      failed(cause);
  } finally {
    if (ticket === generation) editorLoading.value = false;
  }
}
async function openEditor(pack?: AdminStickerPack) {
  if (locked.value) return;
  generation++;
  reading?.abort();
  transfer?.abort();
  queue.value = [];
  previews.value = {};
  detail.value = undefined;
  editingId.value = pack?.id || "";
  previewing.value = "";
  name.value = pack?.name || "";
  description.value = pack?.description || "";
  editorError.value = "";
  conflict.value = false;
  editor.value = true;
  if (!pack) return;
  const ticket = generation,
    current = new AbortController();
  reading = current;
  editorLoading.value = true;
  try {
    const value = await api.get(pack.id, current.signal);
    if (alive && ticket === generation && !current.signal.aborted) {
      detail.value = value;
      name.value = value.pack.name;
      description.value = value.pack.description;
    }
  } catch (cause) {
    if (alive && ticket === generation && !current.signal.aborted)
      failed(cause);
  } finally {
    if (ticket === generation) editorLoading.value = false;
  }
}
async function saveMetadata() {
  if (locked.value || !editable.value) return;
  if (editingId.value && !detail.value) {
    editorError.value = "尚未读取当前包，请重新加载后再保存。";
    return;
  }
  if (
    !name.value.trim() ||
    name.value.trim().length > 60 ||
    description.value.trim().length > 300
  ) {
    editorError.value = "请填写1–60字的包名称，说明最多300字。";
    return;
  }
  const current = new AbortController();
  mutation = current;
  const ticket = generation;
  mutating.value = true;
  editorError.value = "";
  try {
    const input = {
      name: name.value.trim(),
      description: description.value.trim(),
      ...(detail.value ? { revision: detail.value.pack.revision } : {}),
    };
    const value = detail.value
      ? await api.update(detail.value.pack.id, input, current.signal)
      : await api.create(input, current.signal);
    if (!alive || ticket !== generation || current.signal.aborted) return;
    detail.value = value;
    editingId.value = value.pack.id;
    name.value = value.pack.name;
    description.value = value.pack.description;
    notice.value = "表情包草稿已保存，可继续上传图片后整包发布。";
    await load();
  } catch (cause) {
    if (alive && ticket === generation && !current.signal.aborted)
      failed(cause);
  } finally {
    if (ticket === generation) mutating.value = false;
  }
}
function selectFiles(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  input.value = "";
  if (!files.length || locked.value || !detail.value || !editable.value) return;
  if (detail.value.pack.itemCount + remaining.value + files.length > 200) {
    editorError.value = "每包最多200张，请减少选择的图片。";
    return;
  }
  if (files.some((file) => !file.size || file.size > 10 * 1024 * 1024)) {
    editorError.value = "原图不能为空，单张不能超过10 MB。";
    return;
  }
  editorError.value = "";
  queue.value.push(
    ...files.map((file) => ({
      clientId: crypto.randomUUID(),
      file,
      name:
        file.name
          .replace(/\.[^.]+$/, "")
          .trim()
          .slice(0, 60) || "表情",
      tags: "",
      dataUrl: "",
      attempted: false,
      status: "pending" as const,
      error: "",
    })),
  );
}
async function uploadBatch() {
  if (locked.value || !detail.value || !editable.value || !remaining.value)
    return;
  const ticket = generation,
    id = detail.value.pack.id,
    current = new AbortController();
  transfer = current;
  uploading.value = true;
  paused = false;
  editorError.value = "";
  try {
    // Refresh before retrying an interrupted batch; clientId still makes a lost response idempotent.
    const fresh = await api.get(id, current.signal);
    if (!alive || ticket !== generation || current.signal.aborted) return;
    if (
      fresh.pack.name !== detail.value.pack.name ||
      fresh.pack.description !== detail.value.pack.description
    ) {
      conflict.value = true;
      editorError.value = "包信息已被其他管理员修改，请重新加载后再上传。";
      return;
    }
    detail.value = fresh;
    if (detail.value.pack.status === "published") {
      conflict.value = true;
      editorError.value = "表情包已发布，请先下架再上传。";
      return;
    }
    for (const entry of queue.value) {
      if (paused || !alive || ticket !== generation || current.signal.aborted)
        break;
      if (entry.status === "saved") continue;
      try {
        if (!entry.name.trim()) throw new Error("请填写图片名称。");
        const tags = [
          ...new Set(
            entry.tags
              .split(/[,，]/)
              .map((tag) => tag.trim())
              .filter(Boolean),
          ),
        ];
        if (tags.length > 12 || tags.some((tag) => tag.length > 30))
          throw new Error("每张最多12个标签，每个标签最多30字。");
        entry.status = "processing";
        entry.error = "";
        if (!entry.dataUrl)
          entry.dataUrl = await prepareCover(entry.file, {
            maxLength: 690_000,
            inputTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"],
          });
        if (
          paused ||
          !alive ||
          ticket !== generation ||
          current.signal.aborted
        ) {
          entry.status = "error";
          entry.error = "已暂停，可继续上传。";
          break;
        }
        entry.status = "uploading";
        entry.attempted = true;
        const value = await api.upload(
          id,
          {
            clientId: entry.clientId,
            name: entry.name.trim(),
            tags,
            dataUrl: entry.dataUrl,
            revision: detail.value.pack.revision,
          },
          current.signal,
        );
        if (!alive || ticket !== generation || current.signal.aborted) return;
        detail.value = value;
        entry.status = "saved";
      } catch (cause) {
        if (!alive || ticket !== generation) return;
        entry.status = "error";
        entry.error = paused ? "已暂停，可继续上传。" : message(cause);
        if (paused || current.signal.aborted) break;
        if (
          cause instanceof AdminApiError &&
          [
            "STICKER_CONFLICT",
            "STICKER_PUBLISHED",
            "FORBIDDEN",
            "SESSION_EXPIRED",
          ].includes(cause.code)
        ) {
          failed(cause);
          break;
        }
        // A transport failure may have committed on the server. Read the revision before the next image.
        try {
          const fresh = await api.get(id, current.signal);
          if (
            fresh.pack.name !== detail.value.pack.name ||
            fresh.pack.description !== detail.value.pack.description
          ) {
            conflict.value = true;
            editorError.value = "包信息已被其他管理员修改，请重新加载。";
            break;
          }
          detail.value = fresh;
        } catch (failure) {
          failed(failure);
          break;
        }
        if (detail.value.pack.status === "published") {
          conflict.value = true;
          editorError.value = "表情包已发布，请重新加载。";
          break;
        }
      }
    }
    if (alive && ticket === generation && !current.signal.aborted) {
      notice.value = `本次已保存${saved.value}张，未完成${remaining.value}张；发布前可继续重试。`;
      await load();
    }
  } catch (cause) {
    if (alive && ticket === generation && !paused && !current.signal.aborted)
      failed(cause);
  } finally {
    if (ticket === generation) uploading.value = false;
  }
}
function pauseUploads() {
  paused = true;
  transfer?.abort();
}
async function preview(item: AdminStickerPackItem) {
  if (previews.value[item.id] || previewing.value || !detail.value) return;
  const ticket = generation,
    current = new AbortController();
  reading = current;
  previewing.value = item.id;
  try {
    const value = await api.content(
      detail.value.pack.id,
      item.id,
      current.signal,
    );
    if (!isCoverImage(value.dataUrl) || value.dataUrl.length > 700_000)
      throw new Error("表情图片格式无效。");
    if (alive && ticket === generation && !current.signal.aborted)
      previews.value[item.id] = value.dataUrl;
  } catch (cause) {
    if (alive && ticket === generation && !current.signal.aborted)
      editorError.value = message(cause);
  } finally {
    if (ticket === generation) previewing.value = "";
  }
}
function prepare(
  pack: AdminStickerPack,
  action: "publish" | "withdraw" | "delete",
  item?: AdminStickerPackItem,
) {
  if (locked.value) return;
  if (
    action === "publish" &&
    detail.value?.pack.id === pack.id &&
    remaining.value
  ) {
    editorError.value = "还有未完成的上传，请先重试或移除未完成任务，再发布。";
    return;
  }
  confirmation.value = { pack, action, item };
  editorError.value = "";
  conflict.value = false;
}
async function confirm() {
  const value = confirmation.value;
  if (!value || locked.value || conflict.value) return;
  const current = new AbortController();
  mutation = current;
  const ticket = generation;
  mutating.value = true;
  try {
    let changed: AdminStickerPackDetail | undefined;
    if (value.item)
      changed = await api.remove(
        value.pack.id,
        value.item.id,
        value.pack.revision,
        current.signal,
      );
    else if (value.action === "publish")
      changed = await api.publish(
        value.pack.id,
        value.pack.revision,
        current.signal,
      );
    else if (value.action === "withdraw")
      changed = await api.withdraw(
        value.pack.id,
        value.pack.revision,
        current.signal,
      );
    else await api.delete(value.pack.id, value.pack.revision, current.signal);
    if (!alive || ticket !== generation || current.signal.aborted) return;
    if (detail.value?.pack.id === value.pack.id) {
      if (changed) detail.value = changed;
      else {
        editor.value = false;
        queue.value = [];
      }
    }
    notice.value = value.item
      ? "已从当前包移除；已发送或下载的图片继续保留。"
      : `表情包已${actionLabel(value.action)}。`;
    confirmation.value = undefined;
    await load();
  } catch (cause) {
    if (alive && ticket === generation && !current.signal.aborted)
      failed(cause);
  } finally {
    if (ticket === generation) mutating.value = false;
  }
}
function dismissConfirmation() {
  if (!mutating.value) {
    confirmation.value = undefined;
    conflict.value = false;
  }
}
onBeforeUnmount(() => {
  alive = false;
  generation++;
  listing?.abort();
  reading?.abort();
  mutation?.abort();
  transfer?.abort();
});
</script>

<template>
  <details class="sticker-pack-manager" :open="opened" @toggle="toggle">
    <summary>表情包整包管理</summary>
    <p class="sticker-pack-help">
      多张图片组成一个包，保存草稿后统一发布。用户可整包下载到本机并按包删除；下架不影响已下载或已发送的图片。内置基础包由资源目录发布。
    </p>
    <div v-if="opened">
      <form class="sticker-pack-toolbar" @submit.prevent="load(true)">
        <input
          v-model="query"
          type="search"
          maxlength="60"
          aria-label="搜索表情包"
          placeholder="搜索包名称"
        />
        <select v-model="status" aria-label="表情包状态" @change="load(true)">
          <option value="">全部状态</option>
          <option value="draft">草稿</option>
          <option value="published">已发布</option>
          <option value="withdrawn">已下架</option>
        </select>
        <button class="admin-button" :disabled="loading" type="submit">
          搜索表情包
        </button>
        <button
          class="admin-button"
          :disabled="loading || locked"
          type="button"
          @click="load()"
        >
          刷新表情包
        </button>
        <button
          class="admin-button admin-button-primary"
          :disabled="locked"
          type="button"
          @click="openEditor()"
        >
          创建表情包
        </button>
      </form>
      <p v-if="notice" class="admin-success-notice" role="status">
        {{ notice }}
      </p>
      <p v-if="error" class="admin-alert" role="alert">{{ error }}</p>
      <p v-if="loading" role="status">正在读取表情包…</p>
      <p v-else-if="result && !result.items.length">
        尚无匹配的后台表情包，可先创建草稿。
      </p>
      <div class="sticker-pack-grid">
        <article
          v-for="pack in result?.items"
          :key="pack.id"
          class="sticker-pack-card"
        >
          <h3>{{ pack.name }}</h3>
          <span v-if="pack.source === 'builtin'" class="sticker-pack-help"
            >内置</span
          >
          <p>{{ pack.description }}</p>
          <small
            >{{ statusLabel(pack.status) }} · {{ pack.itemCount }}张 ·
            {{ (pack.byteSize / 1024).toFixed(1) }} KiB · 修订{{
              pack.revision
            }}</small
          >
          <div class="sticker-pack-toolbar">
            <button
              class="admin-button"
              :disabled="locked"
              type="button"
              @click="openEditor(pack)"
            >
              {{ pack.source === "builtin" ? "查看表情包" : "管理表情包" }}
            </button>
            <button
              v-if="pack.status === 'published' && pack.source !== 'builtin'"
              class="admin-button"
              :disabled="locked"
              type="button"
              @click="prepare(pack, 'withdraw')"
            >
              下架表情包
            </button>
            <template v-else-if="pack.source !== 'builtin'"
              ><button
                class="admin-button admin-button-primary"
                :disabled="locked || !pack.itemCount"
                type="button"
                @click="prepare(pack, 'publish')"
              >
                发布表情包</button
              ><button
                class="admin-button admin-button-danger"
                :disabled="locked"
                type="button"
                @click="prepare(pack, 'delete')"
              >
                删除表情包
              </button></template
            >
          </div>
        </article>
      </div>
      <footer v-if="result?.total" class="sticker-pack-toolbar">
        <span>共{{ result.total }}包 · {{ page + 1 }} / {{ pages }}页</span
        ><button
          class="admin-button"
          type="button"
          :disabled="loading || page === 0"
          @click="
            page--;
            load();
          "
        >
          上一页表情包</button
        ><button
          class="admin-button"
          type="button"
          :disabled="loading || page + 1 >= pages"
          @click="
            page++;
            load();
          "
        >
          下一页表情包
        </button>
      </footer>
    </div>
    <AdminDialog
      v-if="editor"
      :title="
        detail?.pack.source === 'builtin'
          ? '查看表情包'
          : detail || editingId
            ? '管理表情包'
            : '创建表情包'
      "
      :busy="mutating"
      @close="closeEditor"
    >
      <p v-if="editorLoading" role="status">正在读取当前包…</p>
      <form
        id="sticker-pack-metadata"
        class="sticker-pack-form"
        @submit.prevent="saveMetadata"
      >
        <div class="admin-form-field">
          <label for="sticker-pack-name">包名称</label
          ><input
            id="sticker-pack-name"
            v-model="name"
            maxlength="60"
            :disabled="locked || !editable"
          />
        </div>
        <div class="admin-form-field">
          <label for="sticker-pack-description">包说明</label
          ><textarea
            id="sticker-pack-description"
            v-model="description"
            maxlength="300"
            rows="2"
            :disabled="locked || !editable"
          ></textarea>
        </div>
        <button
          v-if="editable && (!editingId || detail)"
          class="admin-button"
          type="submit"
          :disabled="locked"
        >
          {{ detail ? "保存包信息" : "创建草稿并添加图片" }}
        </button>
      </form>
      <p v-if="editorError && !confirmation" class="admin-alert" role="alert">
        {{ editorError }}
      </p>
      <button
        v-if="(detail || editingId) && !locked"
        class="admin-button"
        type="button"
        @click="refreshEditor"
      >
        {{
          detail?.pack.source === "builtin"
            ? "刷新表情包"
            : "重新加载当前包（重置名称修改）"
        }}
      </button>
      <p v-if="!detail && !editingId" class="sticker-pack-help">
        先创建草稿，再一次选择多张图片。关闭窗口不会删除已保存的草稿。
      </p>
      <template v-if="detail">
        <p v-if="detail.pack.source === 'builtin'" class="sticker-pack-help">
          内置 · {{ detail.pack.itemCount }}张 ·
          {{ (detail.pack.byteSize / 1024 / 1024).toFixed(2) }} MiB
        </p>
        <p v-else class="sticker-pack-help">
          {{ statusLabel(detail.pack.status) }} · 已保存{{
            detail.pack.itemCount
          }}张 / 200张 · {{ (detail.pack.byteSize / 1024 / 1024).toFixed(2) }} /
          30 MiB
        </p>
        <div v-if="editable" class="admin-form-field">
          <label for="sticker-pack-files">选择多张表情图片</label
          ><input
            id="sticker-pack-files"
            type="file"
            multiple
            accept=".png,.jpg,.jpeg,.webp,.gif,image/png,image/jpeg,image/webp,image/gif"
            :disabled="locked"
            @change="selectFiles"
          />
          <small
            >原图单张不超过10 MB；逐张压缩为512
            KiB以内的静态PNG/JPEG/WebP，保留比例和透明背景。GIF上传会取静态画面。</small
          >
        </div>
        <section
          v-if="queue.length"
          class="sticker-pack-upload"
          aria-label="表情上传队列"
        >
          <h3>本次上传 {{ saved }} / {{ queue.length }}</h3>
          <div class="sticker-pack-toolbar">
            <button
              v-if="!uploading"
              class="admin-button admin-button-primary"
              type="button"
              :disabled="locked || !editable || !remaining"
              @click="uploadBatch"
            >
              继续上传 / 重试失败项</button
            ><button
              v-else
              class="admin-button"
              type="button"
              @click="pauseUploads"
            >
              暂停上传
            </button>
          </div>
          <div class="sticker-upload-list">
            <article
              v-for="entry in queue"
              :key="entry.clientId"
              class="sticker-upload-row"
            >
              <img
                v-if="entry.dataUrl"
                :src="entry.dataUrl"
                :alt="entry.name"
              />
              <div>
                <input
                  v-model="entry.name"
                  maxlength="60"
                  aria-label="待上传图片名称"
                  :disabled="locked || entry.attempted"
                /><input
                  v-model="entry.tags"
                  aria-label="待上传图片标签"
                  placeholder="标签，以逗号分隔（可选）"
                  :disabled="locked || entry.attempted"
                /><small>{{
                  {
                    pending: "待处理",
                    processing: "压缩中",
                    uploading: "上传中",
                    saved: "已保存",
                    error: "未完成",
                  }[entry.status]
                }}</small>
                <p v-if="entry.error" class="admin-alert" role="alert">
                  {{ entry.error }}
                </p>
              </div>
              <button
                v-if="entry.status !== 'saved'"
                class="admin-button"
                type="button"
                :disabled="locked"
                @click="
                  queue = queue.filter(
                    (item) => item.clientId !== entry.clientId,
                  )
                "
              >
                移除任务
              </button>
            </article>
          </div>
        </section>
        <section v-if="detail.items.length" aria-label="包内已保存表情">
          <h3>包内表情</h3>
          <div class="sticker-upload-list">
            <article
              v-for="item in detail.items"
              :key="item.id"
              class="sticker-upload-row"
            >
              <img
                v-if="previews[item.id]"
                :src="previews[item.id]"
                :alt="item.name"
              />
              <div>
                <strong>{{ item.name }}</strong
                ><small
                  >{{ item.width }} × {{ item.height }} ·
                  {{ (item.byteSize / 1024).toFixed(1) }} KiB</small
                ><small>{{ item.tags.join(" · ") }}</small>
              </div>
              <button
                v-if="!previews[item.id]"
                class="admin-button"
                type="button"
                :disabled="!!previewing"
                @click="preview(item)"
              >
                {{ previewing === item.id ? "读取中…" : "预览图片" }}
              </button>
              <button
                v-if="editable"
                class="admin-button"
                type="button"
                :disabled="locked"
                @click="prepare(detail.pack, 'delete', item)"
              >
                移除图片
              </button>
            </article>
          </div>
        </section>
      </template>
      <template #footer
        ><button
          class="admin-button"
          type="button"
          :disabled="mutating"
          @click="closeEditor"
        >
          关闭</button
        ><button
          v-if="detail && editable"
          class="admin-button admin-button-primary"
          type="button"
          :disabled="locked || !detail.items.length || !!remaining"
          @click="prepare(detail.pack, 'publish')"
        >
          发布整个表情包</button
        ><button
          v-if="
            detail?.pack.status === 'published' &&
            detail.pack.source !== 'builtin'
          "
          class="admin-button"
          type="button"
          :disabled="locked"
          @click="prepare(detail.pack, 'withdraw')"
        >
          下架整个表情包
        </button></template
      >
    </AdminDialog>
    <AdminDialog
      v-if="confirmation"
      :title="
        confirmation.item
          ? '确认移除图片'
          : `确认${actionLabel(confirmation.action)}表情包`
      "
      :busy="mutating"
      @close="dismissConfirmation"
    >
      <p v-if="confirmation.item">
        从「{{ confirmation.pack.name }}」移除「{{ confirmation.item.name }}」？
      </p>
      <p v-else>
        确认{{ actionLabel(confirmation.action) }}「{{
          confirmation.pack.name
        }}」（{{ confirmation.pack.itemCount }}张）？
      </p>
      <p class="sticker-pack-help">
        {{
          confirmation.action === "publish"
            ? "发布后用户即可整包下载；再次编辑前需要先下架。"
            : "已下载的包和已发送的图片继续保留。"
        }}
      </p>
      <p v-if="editorError" class="admin-alert" role="alert">
        {{ editorError }}
      </p>
      <template #footer
        ><button
          class="admin-button"
          :disabled="mutating"
          type="button"
          @click="dismissConfirmation"
        >
          取消</button
        ><button
          class="admin-button admin-button-primary"
          :disabled="mutating || conflict"
          type="button"
          @click="confirm"
        >
          {{
            confirmation.item
              ? "确认移除图片"
              : `确认${actionLabel(confirmation.action)}表情包`
          }}
        </button></template
      >
    </AdminDialog>
  </details>
</template>

<style scoped>
.sticker-pack-manager {
  min-width: 0;
  margin: 20px 0;
  padding: 18px;
  border: 1px solid var(--admin-line);
  border-radius: 16px;
  background: var(--admin-panel);
}
.sticker-pack-manager > summary {
  min-height: 34px;
  color: var(--admin-ink);
  font-weight: 600;
  cursor: pointer;
}
.sticker-pack-help,
.sticker-pack-card p {
  color: var(--admin-muted);
  font-size: 12px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.sticker-pack-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 12px 0;
}
.sticker-pack-toolbar input {
  flex: 1 1 160px;
  min-width: 0;
}
.sticker-pack-toolbar select {
  max-width: 100%;
}
.sticker-pack-toolbar input,
.sticker-pack-toolbar select {
  min-height: 40px;
  padding: 9px 12px;
  border: 1px solid var(--admin-line);
  border-radius: 12px;
  background: var(--admin-panel);
  color: var(--admin-ink);
  font: inherit;
  box-sizing: border-box;
}
.sticker-pack-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 12px;
}
.sticker-pack-card {
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--admin-line);
  border-radius: 12px;
  overflow-wrap: anywhere;
}
.sticker-pack-card h3,
.sticker-pack-upload h3 {
  margin: 0 0 8px;
  font-size: 14px;
}
.sticker-pack-card small,
.sticker-upload-row small,
.admin-form-field small {
  display: block;
  color: var(--admin-muted);
  font-size: 11px;
  line-height: 1.7;
}
.sticker-pack-form {
  display: grid;
  gap: 14px;
  margin-bottom: 14px;
}
.sticker-pack-form > button {
  justify-self: start;
}
.sticker-pack-form textarea {
  width: 100%;
  min-width: 0;
  padding: 11px 14px;
  border: 1px solid var(--admin-line);
  border-radius: 15px;
  background: var(--admin-soft);
  color: var(--admin-ink);
  font: inherit;
  box-sizing: border-box;
  resize: vertical;
}
.sticker-pack-upload {
  margin: 18px 0;
}
.sticker-upload-list {
  display: grid;
  gap: 10px;
  max-height: 340px;
  padding: 2px;
  overflow: auto;
}
.sticker-upload-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 9px;
  min-width: 0;
  padding: 10px;
  border: 1px solid var(--admin-line);
  border-radius: 11px;
}
.sticker-upload-row > div {
  flex: 1 1 140px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.sticker-upload-row input {
  width: 100%;
  min-width: 0;
  margin-bottom: 5px;
}
.sticker-upload-row img {
  flex: 0 0 48px;
  width: 48px;
  height: 48px;
  object-fit: contain;
}
.sticker-upload-row strong {
  font-size: 13px;
}
.sticker-upload-row .admin-alert {
  margin: 4px 0;
}
@media (max-width: 480px) {
  .sticker-pack-manager {
    padding: 12px;
  }
  .sticker-pack-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
