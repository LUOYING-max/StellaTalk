<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch,
} from "vue";
import {
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Images,
  Plus,
  RefreshCw,
  Search,
  Smile,
} from "lucide-vue-next";
import { adminApi } from "../api";
import { AdminApiError } from "../http";
import AdminDialog from "../components/AdminDialog.vue";
import AdminState from "../components/AdminState.vue";
import BuiltinMediaManager from "../components/BuiltinMediaManager.vue";
import AdminPetManager from "../components/AdminPetManager.vue";
import StickerPackManager from "../components/StickerPackManager.vue";
import { isCoverImage, prepareCover } from "../../core/media/cover";
import type {
  AdminMedia,
  AdminMediaInput,
  AdminMediaKind,
  AdminMediaPack,
  AdminMediaPage,
  AdminMediaStatus,
} from "../types";

const result = ref<AdminMediaPage | null>(null);
const section = ref("media");
const sections = [
  { id: "media", label: "图片与表情" },
  { id: "pets", label: "聊天宠物" },
  { id: "stickers", label: "表情包" },
  { id: "builtin", label: "内置素材" },
];
const packs = ref<AdminMediaPack[]>([]);
const packError = ref("");
const packId = ref("");
const kind = ref<AdminMediaKind | "">("");
const status = ref<AdminMediaStatus | "">("");
const searchDraft = ref("");
const query = ref("");
const page = ref(0);
const loading = ref(false);
const error = ref("");
const notice = ref("");
const busy = ref(false);
const processing = ref(false);
const editorOpen = ref(false);
const editing = ref<AdminMedia | null>(null);
const mutationError = ref("");
const conflict = ref(false);
const preview = ref<AdminMedia | null>(null);
const previewUrl = ref("");
const previewError = ref("");
const previewLoading = ref(false);
const editorImage = ref("");
const imageChanged = ref(false);
interface BatchMedia {
  file: File;
  name: string;
  tags: string[];
  image: string;
  status: "pending" | "processing" | "uploading" | "saved" | "error";
  error: string;
}
const batch = ref<BatchMedia[]>([]);
const batchSaved = computed(
  () => batch.value.filter((entry) => entry.status === "saved").length,
);
const batchFailed = computed(
  () => batch.value.filter((entry) => entry.status === "error").length,
);
const batchComplete = computed(
  () => batch.value.length > 0 && batchSaved.value === batch.value.length,
);
const batchStatus = (entry: BatchMedia) =>
  ({
    pending: "待保存",
    processing: "正在处理图片…",
    uploading: "正在保存…",
    saved: "已保存草稿",
    error: "未保存",
  })[entry.status];
const confirmation = ref<{
  item: AdminMedia;
  action: "publish" | "withdraw" | "delete";
} | null>(null);
const draft = reactive({
  packId: "",
  kind: "image" as AdminMediaKind,
  name: "",
  category: "",
  tags: "",
});
const totalPages = computed(() =>
  Math.max(
    1,
    Math.ceil((result.value?.total ?? 0) / (result.value?.size || 24)),
  ),
);
const kindLabel = (value: AdminMediaKind) =>
  value === "sticker" ? "表情" : "图片";
const statusLabel = (value: AdminMediaStatus) =>
  ({ draft: "草稿", published: "已发布", withdrawn: "已下架" })[value];
const character = (id: string) =>
  packs.value.find((pack) => pack.id === id)?.name ?? id;
const confirmationTitle = computed(() =>
  confirmation.value?.action === "publish"
    ? "确认发布素材"
    : confirmation.value?.action === "withdraw"
      ? "确认下架素材"
      : "确认删除素材",
);
let request: AbortController | undefined;
let packRequest: AbortController | undefined;
let mutation: AbortController | undefined;
let contentRequest: AbortController | undefined;
let alive = true;
let editorGeneration = 0;
let generatedTags: string[] | undefined;
let generatedTagText = "";

function message(cause: unknown, fallback: string) {
  return cause instanceof Error ? cause.message : fallback;
}
function mutationFailed(cause: unknown) {
  conflict.value =
    cause instanceof AdminApiError &&
    cause.status === 409 &&
    ["MEDIA_CONFLICT", "MEDIA_PUBLISHED", "MEDIA_NOT_PUBLISHED"].includes(
      cause.code,
    );
  mutationError.value = conflict.value
    ? "素材已被其他管理员修改，请关闭并刷新列表后重新操作。当前编辑尚未提交。"
    : message(cause, "操作未完成，请重试。");
}
async function load() {
  request?.abort();
  const current = new AbortController();
  request = current;
  loading.value = true;
  error.value = "";
  try {
    const value = await adminApi.media(
      {
        packId: packId.value,
        kind: kind.value,
        status: status.value,
        q: query.value,
        page: page.value,
        size: 24,
      },
      current.signal,
    );
    if (!alive || current.signal.aborted) return;
    const last = Math.max(0, Math.ceil(value.total / (value.size || 24)) - 1);
    if (page.value > last) {
      page.value = last;
      return;
    }
    result.value = value;
  } catch (cause) {
    if (alive && !current.signal.aborted)
      error.value = message(cause, "素材列表暂时无法读取。");
  } finally {
    if (request === current) loading.value = false;
  }
}
async function loadPacks() {
  packRequest?.abort();
  const current = new AbortController();
  packRequest = current;
  packError.value = "";
  try {
    const value = await adminApi.mediaPacks(current.signal);
    if (alive && !current.signal.aborted) packs.value = value.items;
  } catch (cause) {
    if (alive && !current.signal.aborted)
      packError.value = message(cause, "角色目录暂时无法读取。");
  }
}
function refresh() {
  void load();
  void loadPacks();
}
function search() {
  query.value = searchDraft.value.trim();
}
function clearFilters() {
  packId.value = "";
  kind.value = "";
  status.value = "";
  searchDraft.value = "";
  query.value = "";
}
function closeEditor() {
  if (busy.value) return;
  editorGeneration++;
  contentRequest?.abort();
  editorOpen.value = false;
  processing.value = false;
  editorImage.value = "";
  editing.value = null;
  batch.value = [];
}
async function content(item: AdminMedia, signal: AbortSignal) {
  const value = await adminApi.mediaContent(item.id, signal);
  if (!isCoverImage(value.dataUrl))
    throw new Error("素材预览格式无效，请刷新后重试。");
  return value.dataUrl;
}
async function openEditor(item?: AdminMedia) {
  if (busy.value || item?.status === "published" || !packs.value.length) return;
  contentRequest?.abort();
  const ticket = ++editorGeneration;
  editing.value = item ?? null;
  Object.assign(draft, {
    packId: item?.packId ?? (packId.value || packs.value[0]?.id || ""),
    kind: item?.kind ?? (kind.value || "image"),
    name: item?.name ?? "",
    category: item?.category ?? "",
    tags: item?.tags.join("，") ?? "",
  });
  generatedTags = item ? [...item.tags] : undefined;
  generatedTagText = draft.tags;
  mutationError.value = "";
  conflict.value = false;
  editorImage.value = "";
  imageChanged.value = false;
  processing.value = false;
  batch.value = [];
  editorOpen.value = true;
  if (!item) return;
  const current = new AbortController();
  contentRequest = current;
  try {
    const url = await content(item, current.signal);
    if (
      alive &&
      editorOpen.value &&
      ticket === editorGeneration &&
      !current.signal.aborted &&
      !imageChanged.value
    )
      editorImage.value = url;
  } catch (cause) {
    if (alive && ticket === editorGeneration && !current.signal.aborted)
      mutationError.value = message(cause, "素材预览无法读取。");
  }
}
function fileMetadata(file: File) {
  const stem = file.name.replace(/\.[^.]+$/, "").trim();
  return {
    name: stem.slice(0, 100),
    tags: stem ? [stem.slice(0, 40)] : [],
  };
}
async function prepareImage(file: File) {
  // The data URL ceiling leaves room for its prefix and Base64 padding.
  const url = await prepareCover(file, {
    maxLength: Math.floor(((140 * 1024 - 32) * 4) / 3),
    inputTypes: ["image/jpeg", "image/png", "image/webp"],
  });
  if (
    !isCoverImage(url) ||
    atob(url.slice(url.indexOf(",") + 1)).length > 140 * 1024
  )
    throw new Error("压缩后的素材仍超过 140 KiB，请选择更小的图片。");
  return url;
}
async function upload(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = "";
  if (
    !files.length ||
    busy.value ||
    processing.value ||
    !editorOpen.value ||
    batchSaved.value > 0
  )
    return;
  const file = files[0]!;
  const ticket = editorGeneration;
  contentRequest?.abort();
  mutationError.value = "";
  batch.value = [];
  if (!editing.value && files.length > 1) {
    editorImage.value = "";
    batch.value = files.map((file) => ({
      file,
      ...fileMetadata(file),
      image: "",
      status: "pending",
      error: "",
    }));
    return;
  }
  processing.value = true;
  try {
    const url = await prepareImage(file);
    if (!alive || !editorOpen.value || ticket !== editorGeneration) return;
    editorImage.value = url;
    imageChanged.value = true;
    if (!editing.value) {
      const metadata = fileMetadata(file);
      draft.name = metadata.name;
      draft.tags = metadata.tags.join("，");
      generatedTags = metadata.tags;
      generatedTagText = draft.tags;
    }
  } catch (cause) {
    if (alive && editorOpen.value && ticket === editorGeneration)
      mutationError.value = message(cause, "图片处理失败，请重新选择。");
  } finally {
    if (ticket === editorGeneration) processing.value = false;
  }
}
async function saveBatch(only?: BatchMedia) {
  if (busy.value || processing.value) return;
  mutationError.value = "";
  const category = draft.category.trim();
  if (!packs.value.some((pack) => pack.id === draft.packId)) {
    mutationError.value = "请选择素材所属角色。";
    return;
  }
  if (!category || category.length > 40) {
    mutationError.value = "请填写 1–40 字的分类。";
    return;
  }
  const entries = batch.value.filter(
    (entry) => entry.status !== "saved" && (!only || entry === only),
  );
  if (!entries.length) return;
  const common = { packId: draft.packId, kind: draft.kind, category };
  const ticket = editorGeneration;
  const current = new AbortController();
  mutation = current;
  busy.value = true;
  const active = () =>
    alive &&
    editorOpen.value &&
    ticket === editorGeneration &&
    !current.signal.aborted;
  try {
    for (const entry of entries) {
      if (!active()) return;
      entry.error = "";
      try {
        if (!entry.name || !entry.tags.length)
          throw new Error("图片文件名需包含名称和标签，请重命名后重新选择。");
        if (!entry.image) {
          entry.status = "processing";
          const image = await prepareImage(entry.file);
          if (!active()) return;
          entry.image = image;
        }
        entry.status = "uploading";
        await adminApi.createMedia(
          {
            ...common,
            name: entry.name,
            tags: entry.tags,
            dataUrl: entry.image,
          },
          current.signal,
        );
        if (!active()) return;
        entry.status = "saved";
      } catch (cause) {
        if (!active()) return;
        entry.status = "error";
        entry.error = message(cause, "素材未能保存，请重试。");
      }
    }
    if (!active()) return;
    notice.value = `已保存 ${batchSaved.value} / ${batch.value.length} 张素材草稿，确认发布后用户才可使用。`;
    await load();
  } finally {
    if (mutation === current) busy.value = false;
  }
}
function input(): AdminMediaInput {
  const name = draft.name.trim();
  const category = draft.category.trim();
  const tags =
    generatedTags && draft.tags === generatedTagText
      ? generatedTags
      : [
          ...new Set(
            draft.tags
              .split(/[,，;；\s]+/u)
              .map((tag) => tag.trim())
              .filter(Boolean),
          ),
        ];
  if (!packs.value.some((pack) => pack.id === draft.packId))
    throw new Error("请选择素材所属角色。");
  if (!name || name.length > 100)
    throw new Error("请填写 1–100 字的素材名称。");
  if (!category || category.length > 40)
    throw new Error("请填写 1–40 字的分类。");
  if (!tags.length || tags.length > 24 || tags.some((tag) => tag.length > 40))
    throw new Error("请填写 1–24 个标签，每个标签最多 40 字。");
  if (!editing.value && !editorImage.value)
    throw new Error("请先选择一张图片。");
  return {
    packId: draft.packId,
    kind: draft.kind,
    name,
    category,
    tags,
    ...(imageChanged.value ? { dataUrl: editorImage.value } : {}),
    ...(editing.value ? { revision: editing.value.revision } : {}),
  };
}
async function save() {
  if (busy.value || processing.value || conflict.value) return;
  if (batch.value.length) {
    await saveBatch();
    return;
  }
  mutationError.value = "";
  let value: AdminMediaInput;
  try {
    value = input();
  } catch (cause) {
    mutationError.value = message(cause, "请检查素材信息。");
    return;
  }
  const current = new AbortController();
  mutation = current;
  busy.value = true;
  try {
    if (editing.value)
      await adminApi.updateMedia(editing.value.id, value, current.signal);
    else await adminApi.createMedia(value, current.signal);
    if (!alive || current.signal.aborted) return;
    editorOpen.value = false;
    editorGeneration++;
    editorImage.value = "";
    notice.value = "素材已保存。预览并确认发布后，用户才可使用。";
    await load();
  } catch (cause) {
    if (alive && !current.signal.aborted) mutationFailed(cause);
  } finally {
    if (mutation === current) busy.value = false;
  }
}
async function openPreview(item: AdminMedia) {
  if (busy.value) return;
  contentRequest?.abort();
  const current = new AbortController();
  contentRequest = current;
  preview.value = item;
  previewUrl.value = "";
  previewError.value = "";
  previewLoading.value = true;
  try {
    const url = await content(item, current.signal);
    if (alive && !current.signal.aborted && preview.value?.id === item.id)
      previewUrl.value = url;
  } catch (cause) {
    if (alive && !current.signal.aborted)
      previewError.value = message(cause, "素材预览无法读取。");
  } finally {
    if (contentRequest === current) previewLoading.value = false;
  }
}
function closePreview() {
  contentRequest?.abort();
  preview.value = null;
  previewUrl.value = "";
}
function prepare(item: AdminMedia, action: "publish" | "withdraw" | "delete") {
  if (busy.value) return;
  mutationError.value = "";
  conflict.value = false;
  confirmation.value = { item, action };
}
async function changeStatus() {
  const change = confirmation.value;
  if (!change || busy.value || conflict.value) return;
  const current = new AbortController();
  mutation = current;
  busy.value = true;
  mutationError.value = "";
  try {
    if (change.action === "publish")
      await adminApi.publishMedia(
        change.item.id,
        change.item.revision,
        current.signal,
      );
    else if (change.action === "withdraw")
      await adminApi.withdrawMedia(
        change.item.id,
        change.item.revision,
        current.signal,
      );
    else
      await adminApi.deleteMedia(
        change.item.id,
        change.item.revision,
        current.signal,
      );
    if (!alive || current.signal.aborted) return;
    confirmation.value = null;
    notice.value =
      change.action === "publish"
        ? "素材已发布，将随公共素材目录刷新提供给绑定该角色的伙伴。"
        : change.action === "withdraw"
          ? "素材已下架，将停止新的素材调用；已发送的聊天和动态仍保留。"
          : "素材已删除。";
    await load();
  } catch (cause) {
    if (alive && !current.signal.aborted) mutationFailed(cause);
  } finally {
    if (mutation === current) busy.value = false;
  }
}
function reloadConflict() {
  if (busy.value) return;
  closeEditor();
  confirmation.value = null;
  conflict.value = false;
  mutationError.value = "";
  refresh();
}
watch([packId, kind, status, query], () => {
  if (page.value !== 0) page.value = 0;
  else void load();
});
watch(page, load);
onMounted(() => {
  void load();
  void loadPacks();
});
onBeforeUnmount(() => {
  alive = false;
  editorGeneration++;
  request?.abort();
  packRequest?.abort();
  mutation?.abort();
  contentRequest?.abort();
});
</script>

<template>
  <div class="admin-page admin-media-page" :aria-busy="loading">
    <header class="admin-page-heading">
      <div>
        <p class="admin-eyebrow">角色图片与表情</p>
        <h1>素材管理</h1>
      </div>
      <div v-if="section === 'media'" class="admin-media-actions">
        <button
          type="button"
          class="admin-icon-button"
          aria-label="刷新素材列表"
          :disabled="loading || busy"
          @click="refresh"
        >
          <RefreshCw :size="20" :class="{ 'admin-spin': loading }" />
        </button>
        <button
          type="button"
          class="admin-button admin-button-primary"
          :disabled="busy || !packs.length"
          @click="openEditor()"
        >
          <Plus :size="17" />添加素材
        </button>
      </div>
    </header>
    <nav class="admin-media-sections" aria-label="素材管理分类">
      <button
        v-for="item in sections"
        :key="item.id"
        type="button"
        :class="{ active: section === item.id }"
        :aria-pressed="section === item.id"
        @click="section = item.id"
      >
        {{ item.label }}
      </button>
    </nav>
    <p v-if="section === 'media'" class="admin-media-help">
      选择角色并上传图片或表情，先保存草稿，再预览和发布。用户需为伙伴绑定对应角色，图片和表情可分别选择。
    </p>
    <p v-if="notice" class="admin-success-notice" role="status">{{ notice }}</p>
    <div v-if="packError" class="admin-alert" role="alert">
      {{ packError
      }}<button type="button" @click="loadPacks">重新读取角色</button>
    </div>
    <BuiltinMediaManager
      v-if="packs.length"
      v-show="section === 'builtin'"
      :packs="packs"
    />
    <AdminPetManager
      v-show="section === 'pets'"
      :expanded="section === 'pets'"
    />
    <StickerPackManager
      v-show="section === 'stickers'"
      :expanded="section === 'stickers'"
    />
    <div v-show="section === 'media'" class="admin-media-section-content">
      <section class="admin-card admin-media-controls" aria-label="筛选素材">
        <form class="admin-search" role="search" @submit.prevent="search">
          <Search :size="18" /><label
            for="admin-media-search"
            class="admin-sr-only"
            >搜索素材</label
          ><input
            id="admin-media-search"
            v-model="searchDraft"
            type="search"
            maxlength="100"
            placeholder="搜索名称、分类或标签"
            :disabled="busy"
          /><button class="admin-search-submit" type="submit" :disabled="busy">
            搜索
          </button>
        </form>
        <div class="admin-media-filters">
          <label
            ><span class="admin-sr-only">所属角色</span
            ><select v-model="packId" aria-label="所属角色" :disabled="busy">
              <option value="">全部角色</option>
              <option v-for="pack in packs" :key="pack.id" :value="pack.id">
                {{ pack.name }}
              </option>
            </select></label
          ><label
            ><span class="admin-sr-only">素材类型</span
            ><select v-model="kind" aria-label="素材类型" :disabled="busy">
              <option value="">图片和表情</option>
              <option value="image">图片</option>
              <option value="sticker">表情</option>
            </select></label
          ><label
            ><span class="admin-sr-only">发布状态</span
            ><select v-model="status" aria-label="发布状态" :disabled="busy">
              <option value="">全部状态</option>
              <option value="draft">草稿</option>
              <option value="published">已发布</option>
              <option value="withdrawn">已下架</option>
            </select></label
          >
        </div>
      </section>
      <div v-if="error && result" class="admin-alert" role="alert">
        {{ error }} 当前显示上次加载的结果。<button type="button" @click="load">
          重试
        </button>
      </div>
      <AdminState
        v-if="loading && !result"
        kind="loading"
        title="正在读取素材"
      />
      <AdminState
        v-else-if="error && !result"
        kind="error"
        title="素材列表暂时无法读取"
        :message="error"
        @retry="load"
      />
      <section
        v-else-if="result && !result.items.length"
        class="admin-card admin-media-empty"
        role="status"
      >
        <Images :size="30" />
        <h2>
          {{
            packId || kind || status || query
              ? "没有找到匹配素材"
              : "还没有后台添加的素材"
          }}
        </h2>
        <p>内置素材保持可用；新增图片和表情会显示在这里。</p>
        <button
          v-if="packId || kind || status || query"
          type="button"
          class="admin-button"
          @click="clearFilters"
        >
          清除筛选
        </button>
      </section>
      <div v-if="result?.items.length" class="admin-media-list">
        <article
          v-for="item in result.items"
          :key="item.id"
          class="admin-card admin-media-item"
        >
          <div class="admin-media-item-heading">
            <span class="admin-media-kind"
              ><Smile v-if="item.kind === 'sticker'" :size="22" /><Images
                v-else
                :size="22"
              />{{ kindLabel(item.kind) }}</span
            ><span class="admin-media-status" :data-status="item.status">{{
              statusLabel(item.status)
            }}</span>
          </div>
          <h2>{{ item.name }}</h2>
          <p>{{ character(item.packId) }} · {{ item.category }}</p>
          <p class="admin-media-tags">
            {{ item.tags.length ? item.tags.join(" · ") : "暂无标签" }}
          </p>
          <small class="admin-media-size"
            >{{ item.width }} × {{ item.height }} ·
            {{ (item.byteSize / 1024).toFixed(1) }} KiB · 版本
            {{ item.revision }}</small
          >
          <div class="admin-media-item-actions">
            <button
              type="button"
              class="admin-button"
              :disabled="busy"
              @click="openPreview(item)"
            >
              预览</button
            ><template v-if="item.status !== 'published'"
              ><button
                type="button"
                class="admin-button"
                :disabled="busy"
                @click="openEditor(item)"
              >
                编辑</button
              ><button
                type="button"
                class="admin-button admin-button-primary"
                :disabled="busy"
                @click="prepare(item, 'publish')"
              >
                发布</button
              ><button
                type="button"
                class="admin-button admin-button-danger"
                :disabled="busy"
                @click="prepare(item, 'delete')"
              >
                删除
              </button></template
            ><button
              v-else
              type="button"
              class="admin-button"
              :disabled="busy"
              @click="prepare(item, 'withdraw')"
            >
              下架
            </button>
          </div>
        </article>
      </div>
      <footer v-if="result && result.total > 0" class="admin-pagination">
        <span
          >共 {{ result.total }} 条新增素材 · 第 {{ page + 1 }} /
          {{ totalPages }} 页</span
        >
        <div>
          <button
            type="button"
            class="admin-button"
            :disabled="page === 0 || loading || busy"
            @click="page--"
          >
            <ChevronLeft :size="17" />上一页</button
          ><button
            type="button"
            class="admin-button"
            :disabled="page + 1 >= totalPages || loading || busy"
            @click="page++"
          >
            下一页<ChevronRight :size="17" />
          </button>
        </div>
      </footer>
    </div>

    <AdminDialog
      v-if="editorOpen"
      class="admin-media-dialog"
      :title="editing ? '编辑素材' : '添加素材'"
      :busy="busy"
      @close="closeEditor"
    >
      <form
        id="admin-media-editor"
        class="admin-media-form"
        @submit.prevent="save"
      >
        <p class="admin-media-help">
          支持 PNG、JPEG、WebP，原图最多 10 MB，浏览器会压缩至 140 KiB
          以内。可多选批量保存草稿，名称和标签自动读取文件名。
        </p>
        <div v-if="!batch.length" class="admin-media-editor-preview">
          <img
            v-if="editorImage"
            :src="editorImage"
            alt="待保存的素材预览"
          /><ImagePlus v-else :size="42" />
        </div>
        <div class="admin-form-field">
          <label for="admin-media-file">{{
            editing ? "替换图片（可选）" : "选择图片（可多选）"
          }}</label
          ><input
            id="admin-media-file"
            type="file"
            :multiple="!editing"
            accept="image/jpeg,image/png,image/webp"
            :disabled="busy || processing || conflict || batchSaved > 0"
            @change="upload"
          /><small v-if="processing" role="status">正在处理图片…</small>
        </div>
        <section
          v-if="batch.length"
          class="admin-media-batch"
          aria-label="批量上传进度"
        >
          <div class="admin-media-batch-summary" role="status">
            <strong>已保存 {{ batchSaved }} / {{ batch.length }}</strong>
            <span v-if="batchFailed">{{ batchFailed }} 项未保存</span>
            <span v-else>{{
              busy
                ? "正在逐张处理…"
                : batchComplete
                  ? "全部保存完成"
                  : "待保存草稿"
            }}</span>
          </div>
          <progress
            :value="batchSaved + batchFailed"
            :max="batch.length"
            aria-label="批量保存完成进度"
          ></progress>
          <ol class="admin-media-batch-list">
            <li
              v-for="(entry, index) in batch"
              :key="index"
              :data-status="entry.status"
            >
              <img v-if="entry.image" :src="entry.image" :alt="entry.name" />
              <ImagePlus v-else :size="26" aria-hidden="true" />
              <div>
                <strong>{{ entry.name || entry.file.name }}</strong>
                <small>标签：{{ entry.tags.join(" · ") || "无" }}</small>
                <span>{{ batchStatus(entry) }}</span>
                <p
                  v-if="entry.error"
                  class="admin-media-batch-error"
                  role="alert"
                >
                  {{ entry.error }}
                </p>
              </div>
              <button
                v-if="entry.status === 'error'"
                type="button"
                class="admin-button"
                :disabled="busy"
                @click="saveBatch(entry)"
              >
                重试
              </button>
            </li>
          </ol>
          <small
            >标签使用完整文件名（不含扩展名），超过 40
            字会截短。重试只处理未保存项，已保存的草稿会保留。</small
          >
        </section>
        <div class="admin-media-form-pair">
          <div class="admin-form-field">
            <label for="admin-media-pack">所属角色</label
            ><select
              id="admin-media-pack"
              v-model="draft.packId"
              :disabled="busy || conflict || batchSaved > 0"
            >
              <option v-for="pack in packs" :key="pack.id" :value="pack.id">
                {{ pack.name }}
              </option>
            </select>
          </div>
          <div class="admin-form-field">
            <label for="admin-media-kind">素材类型</label
            ><select
              id="admin-media-kind"
              v-model="draft.kind"
              :disabled="busy || conflict || batchSaved > 0"
            >
              <option value="image">图片</option>
              <option value="sticker">表情</option>
            </select>
          </div>
        </div>
        <div v-if="!batch.length" class="admin-form-field">
          <label for="admin-media-name">名称</label
          ><input
            id="admin-media-name"
            v-model="draft.name"
            required
            maxlength="100"
            placeholder="例如：开心地打招呼"
            :disabled="busy || conflict"
          />
        </div>
        <div class="admin-form-field">
          <label for="admin-media-category">{{
            batch.length ? "统一分类" : "分类"
          }}</label
          ><input
            id="admin-media-category"
            v-model="draft.category"
            required
            maxlength="40"
            placeholder="例如：日常、情绪、游戏"
            :disabled="busy || conflict || batchSaved > 0"
          />
        </div>
        <div v-if="!batch.length" class="admin-form-field">
          <label for="admin-media-tags">标签（最多 24 个）</label
          ><input
            id="admin-media-tags"
            v-model="draft.tags"
            maxlength="2000"
            placeholder="例如：开心，打招呼，你好"
            :disabled="busy || conflict"
          /><small>默认读取文件名，可用逗号或空格分隔后调整。</small>
        </div>
        <p v-if="mutationError" class="admin-alert" role="alert">
          {{ mutationError }}
        </p>
      </form>
      <template #footer
        ><button
          v-if="conflict"
          type="button"
          class="admin-button"
          @click="reloadConflict"
        >
          关闭并刷新列表</button
        ><button
          v-else
          type="button"
          class="admin-button"
          :disabled="busy"
          @click="closeEditor"
        >
          {{ batchComplete ? "完成" : batchSaved ? "关闭" : "取消" }}</button
        ><button
          type="submit"
          form="admin-media-editor"
          class="admin-button admin-button-primary"
          :disabled="busy || processing || conflict || batchComplete"
        >
          {{
            busy
              ? "保存中…"
              : batch.length
                ? batchComplete
                  ? "全部已保存"
                  : batchFailed
                    ? "重试未保存项"
                    : `保存 ${batch.length} 张草稿`
                : "保存草稿"
          }}
        </button></template
      >
    </AdminDialog>
    <AdminDialog
      v-if="preview"
      class="admin-media-dialog"
      title="素材预览"
      @close="closePreview"
      ><div class="admin-media-preview">
        <p v-if="previewLoading" role="status">正在读取私有预览…</p>
        <p v-else-if="previewError" class="admin-alert" role="alert">
          {{ previewError }}
        </p>
        <img v-else-if="previewUrl" :src="previewUrl" :alt="preview.name" />
        <h2>{{ preview.name }}</h2>
        <p>
          {{ character(preview.packId) }} · {{ kindLabel(preview.kind) }} ·
          {{ preview.category }} · {{ statusLabel(preview.status) }}
        </p>
        <p>{{ preview.tags.join(" · ") }}</p>
      </div></AdminDialog
    >
    <AdminDialog
      v-if="confirmation"
      class="admin-media-dialog"
      :title="confirmationTitle"
      :busy="busy"
      @close="confirmation = null"
      ><p>
        <strong>{{ confirmation.item.name }}</strong> ·
        {{ character(confirmation.item.packId) }} ·
        {{ kindLabel(confirmation.item.kind) }}
      </p>
      <p class="admin-media-confirm-copy">
        {{
          confirmation.action === "publish"
            ? "发布后，绑定该角色的伙伴可在聊天和动态中按内容匹配使用这张素材。请确认图片、角色、名称和标签已经核对。"
            : confirmation.action === "withdraw"
              ? "下架后会从新素材调用中移除。已发送到聊天和动态中的图片会继续保留；如需编辑，请先下架。"
              : "此操作会删除这条未发布的素材记录，无法撤销。已发送的历史内容不受影响。"
        }}
      </p>
      <p v-if="mutationError" class="admin-alert" role="alert">
        {{ mutationError }}
      </p>
      <template #footer
        ><button
          v-if="conflict"
          type="button"
          class="admin-button"
          @click="reloadConflict"
        >
          关闭并刷新列表</button
        ><button
          v-else
          type="button"
          class="admin-button"
          :disabled="busy"
          @click="confirmation = null"
        >
          取消</button
        ><button
          type="button"
          class="admin-button"
          :class="
            confirmation.action === 'delete'
              ? 'admin-button-danger'
              : 'admin-button-primary'
          "
          :disabled="busy || conflict"
          @click="changeStatus"
        >
          {{
            busy
              ? "处理中…"
              : confirmation.action === "publish"
                ? "确认发布"
                : confirmation.action === "withdraw"
                  ? "确认下架"
                  : "确认删除"
          }}
        </button></template
      ></AdminDialog
    >
  </div>
</template>

<style scoped>
.admin-media-sections {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  padding: 6px;
  margin-bottom: 20px;
  border: 1px solid var(--admin-line);
  border-radius: 16px;
  background: var(--admin-soft);
}
.admin-media-sections button {
  min-height: 44px;
  padding: 10px 8px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: var(--admin-muted);
}
.admin-media-sections button.active {
  color: var(--admin-blue);
  background: var(--admin-panel);
  box-shadow: 0 2px 8px #272b3308;
  font-weight: 600;
}
@media (max-width: 400px) {
  .admin-media-sections {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.admin-media-dialog[open] {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  max-height: calc(100dvh - 28px);
}
.admin-media-dialog :deep(.admin-dialog-heading),
.admin-media-dialog :deep(.admin-dialog-footer) {
  flex: 0 0 auto;
}
.admin-media-dialog :deep(.admin-dialog-body) {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  flex: 1 1 auto;
}
.admin-media-actions,
.admin-media-item-heading,
.admin-media-kind,
.admin-media-item-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}
.admin-media-help {
  color: var(--admin-muted);
  font-size: 12px;
  line-height: 1.8;
}
.admin-media-page > .admin-media-help {
  margin-bottom: 20px;
}
.admin-media-builtins {
  margin-bottom: 18px;
  padding: 18px 22px;
}
.admin-media-builtins summary {
  cursor: pointer;
  font-size: 13px;
  font-weight: 600;
}
.admin-media-builtins .admin-media-help {
  margin-top: 12px;
}
.admin-media-pack-counts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
  margin-top: 16px;
}
.admin-media-pack-counts p {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
}
.admin-media-pack-counts span {
  color: var(--admin-muted);
}
.admin-media-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  margin-bottom: 20px;
  padding: 18px;
}
.admin-media-controls .admin-search {
  flex: 1 1 230px;
}
.admin-media-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.admin-media-filters select {
  width: 100%;
  min-height: 40px;
  max-width: 180px;
  padding: 8px 10px;
  border: 1px solid var(--admin-line);
  border-radius: 12px;
  background: var(--admin-panel);
  font-size: 12px;
}
.admin-media-list {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
}
.admin-media-item {
  padding: 20px;
  overflow-wrap: anywhere;
}
.admin-media-item-heading {
  justify-content: space-between;
  margin-bottom: 18px;
}
.admin-media-kind {
  color: var(--admin-muted);
  font-size: 12px;
}
.admin-media-status {
  padding: 3px 9px;
  border-radius: 999px;
  color: #716673;
  background: #eeeaef;
  font-size: 11px;
}
.admin-media-status[data-status="published"] {
  color: #2c7658;
  background: #e6f3eb;
}
.admin-media-item h2 {
  font-size: 17px;
  line-height: 1.5;
  margin-bottom: 8px;
}
.admin-media-item > p {
  font-size: 12px;
  color: var(--admin-muted);
}
.admin-media-tags {
  min-height: 38px;
  margin-top: 8px !important;
}
.admin-media-size {
  display: block;
  margin-top: 12px;
  color: var(--admin-muted);
  font-size: 11px;
}
.admin-media-item-actions {
  flex-wrap: wrap;
  margin-top: 18px;
  gap: 6px;
}
.admin-media-item-actions .admin-button {
  padding: 7px 10px;
  min-height: 36px;
  font-size: 12px !important;
}
.admin-media-empty {
  display: grid;
  justify-items: center;
  gap: 13px;
  padding: 45px 20px;
  text-align: center;
}
.admin-media-empty p {
  color: var(--admin-muted);
  font-size: 12px;
}
.admin-media-form {
  display: grid;
  gap: 16px;
}
.admin-media-form-pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.admin-media-editor-preview {
  display: grid;
  place-items: center;
  min-height: 160px;
  max-height: 240px;
  padding: 12px;
  border: 1px solid var(--admin-line);
  border-radius: 16px;
  background: var(--admin-soft);
  color: var(--admin-muted);
}
.admin-media-editor-preview img {
  display: block;
  max-width: 100%;
  max-height: 215px;
  object-fit: contain;
}
.admin-media-batch {
  display: grid;
  gap: 10px;
  min-width: 0;
}
.admin-media-batch-summary {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}
.admin-media-batch-summary span {
  color: var(--admin-muted);
}
.admin-media-batch progress {
  width: 100%;
  height: 7px;
  accent-color: var(--admin-blue);
}
.admin-media-batch-list {
  display: grid;
  gap: 0;
  max-height: 300px;
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.admin-media-batch-list li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 0;
  border-bottom: 1px solid var(--admin-line);
}
.admin-media-batch-list li > img,
.admin-media-batch-list li > svg {
  flex-shrink: 0;
  width: 42px;
  height: 42px;
  object-fit: contain;
  border-radius: 7px;
  background: var(--admin-soft);
}
.admin-media-batch-list li > div {
  display: grid;
  flex: 1;
  gap: 3px;
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 12px;
}
.admin-media-batch-list li > div > span {
  color: var(--admin-muted);
  font-size: 11px;
}
.admin-media-batch-list li[data-status="saved"] > div > span {
  color: #2c7658;
}
.admin-media-batch-list li > button {
  flex-shrink: 0;
  min-height: 36px;
  padding: 6px 9px;
}
.admin-media-batch-error {
  color: var(--admin-danger, #b84151);
}
.admin-media-form small {
  color: var(--admin-muted);
  font-size: 11px;
  line-height: 1.6;
}
.admin-media-preview {
  display: grid;
  justify-items: center;
  gap: 14px;
  overflow-wrap: anywhere;
}
.admin-media-preview img {
  display: block;
  max-width: 100%;
  max-height: 55vh;
  object-fit: contain;
}
.admin-media-preview h2 {
  font-size: 18px;
}
.admin-media-preview p {
  font-size: 12px;
  color: var(--admin-muted);
  text-align: center;
}
.admin-media-confirm-copy {
  margin-top: 16px !important;
  font-size: 13px;
  line-height: 1.9;
  color: var(--admin-muted);
}
@media (max-width: 1100px) {
  .admin-media-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 580px) {
  .admin-media-list {
    grid-template-columns: minmax(0, 1fr);
  }
  .admin-media-filters {
    width: 100%;
  }
  .admin-media-filters label {
    flex: 1;
    min-width: 0;
  }
  .admin-media-filters select {
    font-size: 11px;
    padding: 8px 6px;
  }
  .admin-media-page .admin-page-heading {
    gap: 10px;
  }
  .admin-media-actions {
    gap: 7px;
  }
  .admin-media-actions .admin-button {
    padding: 8px 10px;
  }
  .admin-media-form-pair {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
