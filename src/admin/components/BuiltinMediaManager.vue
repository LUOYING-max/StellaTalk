<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import { adminApi } from "../api";
import { AdminApiError } from "../http";
import { isCoverImage, prepareCover } from "../../core/media/cover";
import AdminDialog from "./AdminDialog.vue";
import AdminState from "./AdminState.vue";
import type {
  AdminBuiltinMedia,
  AdminBuiltinMediaPage,
  AdminMediaKind,
  AdminMediaPack,
} from "../types";

defineProps<{ packs: AdminMediaPack[] }>();
const expanded = ref(false);
const packId = ref("");
const kind = ref<AdminMediaKind | "">("");
const searchDraft = ref("");
const query = ref("");
const page = ref(0);
const result = ref<AdminBuiltinMediaPage | null>(null);
const loading = ref(false);
const error = ref("");
const notice = ref("");
const editing = ref<AdminBuiltinMedia | null>(null);
const confirmation = ref<{
  item: AdminBuiltinMedia;
  action: "delete" | "restore";
} | null>(null);
const draft = reactive({ name: "", category: "", tags: "" });
const image = ref("");
const imageChanged = ref(false);
const processing = ref(false);
const busy = ref(false);
const mutationError = ref("");
const conflict = ref(false);
const totalPages = computed(() =>
  Math.max(
    1,
    Math.ceil((result.value?.total ?? 0) / (result.value?.size || 24)),
  ),
);
let alive = true;
let generation = 0;
let request: AbortController | undefined;
let contentRequest: AbortController | undefined;
let mutation: AbortController | undefined;

function message(cause: unknown, fallback: string) {
  return cause instanceof Error ? cause.message : fallback;
}
async function load() {
  if (!expanded.value) return;
  request?.abort();
  const current = new AbortController();
  request = current;
  loading.value = true;
  error.value = "";
  try {
    const value = await adminApi.listBuiltinMedia(
      {
        packId: packId.value,
        kind: kind.value,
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
      error.value = message(cause, "内置素材暂时无法读取。");
  } finally {
    if (request === current) loading.value = false;
  }
}
function toggle(event: Event) {
  expanded.value = (event.target as HTMLDetailsElement).open;
  if (expanded.value && !result.value && !loading.value && !error.value)
    void load();
}
function search() {
  query.value = searchDraft.value.trim();
}
function closeEditor() {
  if (busy.value) return;
  generation++;
  contentRequest?.abort();
  editing.value = null;
  image.value = "";
  processing.value = false;
}
async function openEditor(item: AdminBuiltinMedia) {
  if (busy.value) return;
  contentRequest?.abort();
  const ticket = ++generation;
  const current = new AbortController();
  contentRequest = current;
  editing.value = item;
  Object.assign(draft, {
    name: item.name,
    category: item.category,
    tags: item.tags.join("，"),
  });
  image.value = "";
  imageChanged.value = false;
  processing.value = false;
  mutationError.value = "";
  conflict.value = false;
  try {
    const value = await adminApi.getBuiltinMediaContent(item, current.signal);
    if (
      !alive ||
      current.signal.aborted ||
      ticket !== generation ||
      imageChanged.value
    )
      return;
    if (!isCoverImage(value.dataUrl)) throw new Error("内置素材预览格式无效。");
    image.value = value.dataUrl;
  } catch (cause) {
    if (alive && !current.signal.aborted && ticket === generation)
      mutationError.value = message(
        cause,
        "图片预览无法读取，可重试或选择替换图片。",
      );
  }
}
async function upload(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || !editing.value || busy.value) return;
  const ticket = ++generation;
  contentRequest?.abort();
  processing.value = true;
  mutationError.value = "";
  try {
    const value = await prepareCover(file, {
      maxLength: Math.floor(((140 * 1024 - 32) * 4) / 3),
      inputTypes: ["image/jpeg", "image/png", "image/webp"],
    });
    if (alive && ticket === generation && editing.value) {
      image.value = value;
      imageChanged.value = true;
    }
  } catch (cause) {
    if (alive && ticket === generation) {
      mutationError.value = message(cause, "替换图片处理失败。");
    }
  } finally {
    if (ticket === generation) processing.value = false;
  }
}
function failed(cause: unknown) {
  conflict.value = cause instanceof AdminApiError && cause.status === 409;
  mutationError.value = conflict.value
    ? "素材已被其他管理员修改，请关闭弹窗并刷新列表后重试。当前编辑尚未提交。"
    : message(cause, "操作未完成，请重试。");
}
async function save() {
  if (!editing.value || busy.value || processing.value || conflict.value)
    return;
  const tags = [
    ...new Set(
      draft.tags
        .split(/[，,\r\n]+/u)
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ];
  if (
    !draft.name.trim() ||
    draft.name.trim().length > 100 ||
    !draft.category.trim() ||
    draft.category.trim().length > 40 ||
    !tags.length ||
    tags.length > 24 ||
    tags.some((tag) => tag.length > 40)
  ) {
    mutationError.value =
      "请填写名称、分类和标签；名称最多100字，分类40字，标签最多24个、每个40字。";
    return;
  }
  const current = new AbortController();
  mutation = current;
  busy.value = true;
  mutationError.value = "";
  try {
    await adminApi.updateBuiltinMedia(
      editing.value,
      {
        name: draft.name.trim(),
        category: draft.category.trim(),
        tags,
        revision: editing.value.revision,
        ...(imageChanged.value ? { dataUrl: image.value } : {}),
      },
      current.signal,
    );
    if (!alive || current.signal.aborted) return;
    busy.value = false;
    closeEditor();
    notice.value = "内置素材已更新，用户目录将在下次刷新时读取。";
    await load();
  } catch (cause) {
    if (alive && !current.signal.aborted) failed(cause);
  } finally {
    if (mutation === current) busy.value = false;
  }
}
function prepare(item: AdminBuiltinMedia, action: "delete" | "restore") {
  if (busy.value) return;
  confirmation.value = { item, action };
  mutationError.value = "";
  conflict.value = false;
}
async function confirm() {
  if (!confirmation.value || busy.value || conflict.value) return;
  const { item, action } = confirmation.value;
  const current = new AbortController();
  mutation = current;
  busy.value = true;
  mutationError.value = "";
  try {
    if (action === "delete")
      await adminApi.deleteBuiltinMedia(item, item.revision, current.signal);
    else
      await adminApi.restoreBuiltinMedia(item, item.revision, current.signal);
    if (!alive || current.signal.aborted) return;
    confirmation.value = null;
    notice.value =
      action === "delete"
        ? "内置素材已从用户目录隐藏，已有历史图片仍可读取。"
        : "已恢复项目内置的原始素材和资料。";
    await load();
  } catch (cause) {
    if (alive && !current.signal.aborted) failed(cause);
  } finally {
    if (mutation === current) busy.value = false;
  }
}
watch([packId, kind, query], () => {
  if (page.value !== 0) page.value = 0;
  else void load();
});
watch(page, load);
onBeforeUnmount(() => {
  alive = false;
  generation++;
  request?.abort();
  contentRequest?.abort();
  mutation?.abort();
});
</script>

<template>
  <details class="admin-card admin-media-builtins" @toggle="toggle">
    <summary>内置素材目录 · {{ packs.length }} 个角色及集体图片</summary>
    <p class="builtin-help">
      可修改名称、分类、标签及图片。删除会从用户目录隐藏，已有聊天图片仍保留；恢复可撤销覆盖并还原项目原图。
    </p>
    <div class="admin-media-pack-counts">
      <p v-for="pack in packs" :key="pack.id">
        <strong>{{ pack.name }}</strong
        ><span>{{ pack.imageCount }} 图片 · {{ pack.stickerCount }} 表情</span>
      </p>
    </div>
    <template v-if="expanded">
      <form
        class="builtin-controls"
        aria-label="筛选内置素材"
        @submit.prevent="search"
      >
        <label
          >角色<select
            v-model="packId"
            aria-label="内置素材所属角色"
            :disabled="busy"
          >
            <option value="">全部角色</option>
            <option value="groups">集体图片</option>
            <option v-for="pack in packs" :key="pack.id" :value="pack.id">
              {{ pack.name }}
            </option>
          </select></label
        >
        <label
          >类型<select
            v-model="kind"
            aria-label="内置素材类型"
            :disabled="busy"
          >
            <option value="">图片和表情</option>
            <option value="image">图片</option>
            <option value="sticker">表情</option>
          </select></label
        >
        <label class="builtin-search"
          >搜索<input
            v-model="searchDraft"
            type="search"
            maxlength="100"
            aria-label="搜索内置素材"
            placeholder="名称、分类或标签"
            :disabled="busy"
        /></label>
        <button class="admin-button" :disabled="busy || loading">搜索</button>
        <button
          type="button"
          class="admin-button"
          :disabled="busy || loading"
          @click="load"
        >
          刷新内置素材
        </button>
      </form>
      <p v-if="notice" class="admin-success-notice" role="status">
        {{ notice }}
      </p>
      <AdminState
        v-if="loading && !result"
        kind="loading"
        title="正在读取内置素材"
      />
      <AdminState
        v-else-if="error"
        kind="error"
        title="内置素材读取失败"
        :message="error"
        @retry="load"
      />
      <p v-else-if="result && !result.items.length" role="status">
        没有找到匹配的内置素材。
      </p>
      <div v-if="result && !error" class="builtin-list" :aria-busy="loading">
        <article
          v-for="item in result.items"
          :key="item.packId + ':' + item.id"
          class="builtin-item"
        >
          <div>
            <strong>{{ item.name }}</strong
            ><span class="builtin-status"
              >{{ item.hidden ? "已隐藏" : "可用" }} ·
              {{ item.kind === "sticker" ? "表情" : "图片" }}</span
            >
          </div>
          <p>
            {{
              item.packId === "groups"
                ? "集体图片"
                : packs.find((pack) => pack.id === item.packId)?.name ||
                  item.packId
            }}
            · {{ item.category }}
          </p>
          <p class="builtin-tags">{{ item.tags.join(" · ") || "暂无标签" }}</p>
          <small
            ><template v-if="item.width > 0 && item.height > 0"
              >{{ item.width }} × {{ item.height }} · </template
            ><template v-if="item.byteSize > 0"
              >{{ (item.byteSize / 1024).toFixed(1) }} KiB · </template
            ><template v-else>项目原图 · </template>版本
            {{ item.revision }}</small
          >
          <div class="builtin-actions">
            <button
              type="button"
              class="admin-button"
              :disabled="busy || loading"
              @click="openEditor(item)"
            >
              编辑内置素材</button
            ><button
              v-if="!item.hidden"
              type="button"
              class="admin-button admin-button-danger"
              :disabled="busy || loading"
              @click="prepare(item, 'delete')"
            >
              删除内置素材</button
            ><button
              type="button"
              class="admin-button"
              :disabled="busy || loading"
              @click="prepare(item, 'restore')"
            >
              恢复原始素材
            </button>
          </div>
        </article>
      </div>
      <footer v-if="result && result.total > 0" class="builtin-pagination">
        <span
          >共 {{ result.total }} 条 · 第 {{ page + 1 }} /
          {{ totalPages }} 页</span
        >
        <div class="builtin-actions">
          <button
            type="button"
            class="admin-button"
            :disabled="!page || loading || busy"
            @click="page--"
          >
            上一页</button
          ><button
            type="button"
            class="admin-button"
            :disabled="page + 1 >= totalPages || loading || busy"
            @click="page++"
          >
            下一页
          </button>
        </div>
      </footer>
    </template>
    <AdminDialog
      v-if="editing"
      title="编辑内置素材"
      :busy="busy"
      @close="closeEditor"
    >
      <form
        id="builtin-media-editor"
        class="builtin-form"
        @submit.prevent="save"
      >
        <p class="builtin-help">
          保存后即时更新用户素材目录。替换图片仅用于今后的选择，历史引用保留原图。
        </p>
        <img
          v-if="image"
          class="builtin-preview"
          :src="image"
          alt="内置素材编辑预览"
        />
        <div class="admin-form-field">
          <label for="builtin-name">名称</label
          ><input
            id="builtin-name"
            v-model="draft.name"
            maxlength="100"
            required
            :disabled="busy || conflict"
          />
        </div>
        <div class="admin-form-field">
          <label for="builtin-category">分类</label
          ><input
            id="builtin-category"
            v-model="draft.category"
            maxlength="40"
            required
            :disabled="busy || conflict"
          />
        </div>
        <div class="admin-form-field">
          <label for="builtin-tags">标签</label
          ><input
            id="builtin-tags"
            v-model="draft.tags"
            maxlength="1000"
            placeholder="用逗号分隔"
            :disabled="busy || conflict"
          />
        </div>
        <div class="admin-form-field">
          <label for="builtin-image">替换图片（可选）</label
          ><input
            id="builtin-image"
            type="file"
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            :disabled="busy || processing || conflict"
            @change="upload"
          /><small
            >支持 PNG、JPEG、WebP，原图最多10 MB，本机压缩至140 KiB。</small
          ><small v-if="processing" role="status">正在处理图片…</small>
        </div>
        <p v-if="mutationError" class="admin-alert" role="alert">
          {{ mutationError }}
        </p>
      </form>
      <template #footer
        ><button
          type="button"
          class="admin-button"
          :disabled="busy"
          @click="closeEditor"
        >
          取消</button
        ><button
          type="submit"
          form="builtin-media-editor"
          class="admin-button admin-button-primary"
          :disabled="busy || processing || conflict"
        >
          {{ busy ? "正在保存…" : "保存内置素材" }}
        </button></template
      >
    </AdminDialog>
    <AdminDialog
      v-if="confirmation"
      :title="
        confirmation.action === 'delete' ? '删除内置素材' : '恢复原始素材'
      "
      :busy="busy"
      @close="confirmation = null"
    >
      <p>
        {{
          confirmation.action === "delete"
            ? "将「" +
              confirmation.item.name +
              "」从用户目录隐藏？已有聊天中的图片仍然保留。"
            : "恢复「" +
              confirmation.item.name +
              "」的项目原始图片和资料？当前覆盖设置会被撤销。"
        }}
      </p>
      <p v-if="mutationError" class="admin-alert" role="alert">
        {{ mutationError }}
      </p>
      <template #footer
        ><button
          type="button"
          class="admin-button"
          :disabled="busy"
          @click="confirmation = null"
        >
          取消</button
        ><button
          type="button"
          class="admin-button admin-button-primary"
          :disabled="busy || conflict"
          @click="confirm"
        >
          确认{{ confirmation.action === "delete" ? "删除" : "恢复" }}
        </button></template
      >
    </AdminDialog>
  </details>
</template>

<style scoped>
.admin-media-builtins {
  margin-bottom: 18px;
  padding: 18px 22px;
}
.admin-media-builtins summary {
  cursor: pointer;
  font-size: 13px;
  font-weight: 600;
}
.admin-media-pack-counts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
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
.builtin-help {
  color: var(--admin-muted);
  margin: 12px 0;
}
.builtin-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 10px;
  margin: 16px 0;
}
.builtin-controls label {
  display: grid;
  gap: 5px;
  min-width: 0;
}
.builtin-controls input,
.builtin-controls select {
  min-height: 42px;
  width: 100%;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--admin-line);
  border-radius: 9px;
  background: var(--admin-panel);
}
.builtin-search {
  flex: 1 1 180px;
}
.builtin-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr));
  gap: 12px;
}
.builtin-item {
  min-width: 0;
  display: grid;
  gap: 8px;
  border: 1px solid var(--admin-line);
  border-radius: 12px;
  padding: 14px;
  overflow-wrap: anywhere;
}
.builtin-item strong {
  display: block;
}
.builtin-status,
.builtin-tags,
.builtin-item small {
  color: var(--admin-muted);
  font-size: 12px;
}
.builtin-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.builtin-pagination {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-top: 14px;
}
.builtin-form {
  display: grid;
  gap: 14px;
}
.builtin-preview {
  display: block;
  max-width: 100%;
  width: 220px;
  height: 180px;
  object-fit: contain;
  margin: auto;
}
@media (max-width: 480px) {
  .builtin-controls label {
    flex: 1 1 100%;
  }
  .builtin-controls button {
    flex: 1 1 auto;
  }
}
</style>
