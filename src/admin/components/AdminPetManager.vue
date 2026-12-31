<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { adminApi } from "../api";
import { AdminApiError } from "../http";
import AdminDialog from "./AdminDialog.vue";
import { prepareCover } from "../../core/media/cover";
import { preparePetAtlas } from "../../core/pet/atlas";
import {
  getConversationPet,
  isConversationPetId,
} from "../../core/pet/catalog";
import ConversationPet from "../../components/ConversationPet.vue";
import ContentCreationGuide from "../../components/ContentCreationGuide.vue";
import type { AdminPet, AdminPetPage } from "../types";

const props = defineProps<{ expanded?: boolean }>();
const opened = ref(false);
const result = ref<AdminPetPage>();
const query = ref("");
const status = ref("");
const page = ref(0);
const loading = ref(false);
const busy = ref(false);
const processing = ref(false);
const error = ref("");
const notice = ref("");
const editor = ref(false);
const editing = ref<AdminPet>();
const readOnly = ref(false);
const name = ref("");
const layout = ref<"single" | "atlas">("single");
const image = ref("");
const changed = ref(false);
const editorError = ref("");
const conflict = ref(false);
const confirmation = ref<{
  item: AdminPet;
  action: "publish" | "withdraw" | "delete";
}>();
const pages = computed(() =>
  Math.max(1, Math.ceil((result.value?.total ?? 0) / 24)),
);
const label = (value: string) =>
  ({ draft: "草稿", published: "已发布", withdrawn: "已下架" })[value] || value;
const actionLabel = (value?: string) =>
  ({ publish: "发布", withdraw: "下架", delete: "删除" })[value || ""] || "";
let alive = true;
let generation = 0;
let request: AbortController | undefined;
let contentRequest: AbortController | undefined;
let mutation: AbortController | undefined;
watch(
  () => props.expanded,
  (value) => {
    if (value === undefined) return;
    opened.value = value;
    if (value && !result.value && !loading.value) void load();
  },
);
const renaming = computed(
  () => editing.value?.status === "published" && !readOnly.value,
);
const builtin = computed(() => editing.value?.source === "builtin");

function validPreview(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length > Math.ceil((2 * 1024 * 1024) / 3) * 4 + 32
  )
    return false;
  const match =
    /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(
      value,
    );
  if (!match || match[2]!.length % 4 !== 0) return false;
  try {
    const bytes = atob(match[2]!);
    if (
      !bytes.length ||
      bytes.length > 2 * 1024 * 1024 ||
      btoa(bytes) !== match[2]
    )
      return false;
    if (match[1] === "image/png") return bytes.startsWith("\x89PNG\r\n\x1a\n");
    if (match[1] === "image/jpeg") return bytes.startsWith("\xff\xd8\xff");
    return bytes.startsWith("RIFF") && bytes.slice(8, 12) === "WEBP";
  } catch {
    return false;
  }
}

function message(cause: unknown) {
  return cause instanceof Error ? cause.message : "操作未完成，请重试。";
}
async function load(reset = false) {
  if (reset) page.value = 0;
  request?.abort();
  const current = new AbortController();
  request = current;
  loading.value = true;
  error.value = "";
  try {
    const value = await adminApi.pets(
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
    if (current === request) loading.value = false;
  }
}
function toggle(event: Event) {
  opened.value = (event.target as HTMLDetailsElement).open;
  if (opened.value && !result.value && !loading.value) void load();
}
function closeEditor() {
  if (busy.value) return;
  generation++;
  contentRequest?.abort();
  editor.value = false;
  image.value = "";
  processing.value = false;
}
async function openEditor(item?: AdminPet, preview = false) {
  if (busy.value) return;
  contentRequest?.abort();
  const ticket = ++generation;
  editing.value = item;
  readOnly.value = preview;
  name.value = item?.name || "";
  layout.value = item?.layout || "single";
  image.value = "";
  changed.value = false;
  editorError.value = "";
  conflict.value = false;
  processing.value = false;
  editor.value = true;
  if (!item) return;
  if (item.source === "builtin") {
    if (isConversationPetId(item.id))
      image.value = getConversationPet(item.id).spriteUrl;
    else editorError.value = "当前管理端尚未包含此内置宠物，请更新管理端。";
    return;
  }
  const current = new AbortController();
  contentRequest = current;
  try {
    const value = await adminApi.petContent(item.id, current.signal);
    if (!validPreview(value.dataUrl))
      throw new Error("宠物图片格式无效，请刷新重试。");
    if (
      alive &&
      !current.signal.aborted &&
      ticket === generation &&
      !changed.value
    )
      image.value = value.dataUrl;
  } catch (cause) {
    if (alive && !current.signal.aborted && ticket === generation)
      editorError.value = message(cause);
  }
}
async function upload(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || busy.value || processing.value) return;
  const ticket = generation;
  contentRequest?.abort();
  processing.value = true;
  editorError.value = "";
  try {
    const value =
      layout.value === "atlas"
        ? await preparePetAtlas(file)
        : await prepareCover(file, {
            inputTypes: ["image/png", "image/jpeg", "image/webp"],
          });
    if (!alive || ticket !== generation || !editor.value) return;
    image.value = value;
    changed.value = true;
    if (!editing.value && !name.value)
      name.value = file.name
        .replace(/\.[^.]+$/, "")
        .trim()
        .slice(0, 60);
  } catch (cause) {
    if (alive && ticket === generation) editorError.value = message(cause);
  } finally {
    if (ticket === generation) processing.value = false;
  }
}
function changeLayout() {
  generation++;
  contentRequest?.abort();
  image.value = "";
  changed.value = true;
  processing.value = false;
  editorError.value = "";
}
function failed(cause: unknown) {
  conflict.value =
    cause instanceof AdminApiError &&
    ["MEDIA_CONFLICT", "MEDIA_PUBLISHED", "MEDIA_NOT_PUBLISHED"].includes(
      cause.code,
    );
  editorError.value = conflict.value
    ? "宠物已被其他管理员修改，请关闭并刷新列表后重试。"
    : message(cause);
}
async function save() {
  if (busy.value || processing.value || conflict.value || readOnly.value)
    return;
  editorError.value = "";
  if (!name.value.trim() || name.value.trim().length > 60) {
    editorError.value = "请填写 1–60 字的宠物名称。";
    return;
  }
  if ((!editing.value || changed.value) && !image.value) {
    editorError.value = "请选择宠物图片。";
    return;
  }
  const input = {
    name: name.value.trim(),
    ...(changed.value ? { dataUrl: image.value } : {}),
    ...(editing.value ? { revision: editing.value.revision } : {}),
    ...(!editing.value || layout.value !== (editing.value.layout || "single")
      ? { layout: layout.value }
      : {}),
  };
  const current = new AbortController();
  mutation = current;
  busy.value = true;
  try {
    if (editing.value)
      await adminApi.updatePet(editing.value.id, input, current.signal);
    else await adminApi.createPet(input, current.signal);
    if (!alive || current.signal.aborted) return;
    editor.value = false;
    generation++;
    notice.value = renaming.value
      ? "宠物名称已更新，已发布状态保持不变。"
      : "宠物已保存，确认发布后用户才能选择。";
    await load();
  } catch (cause) {
    if (alive && !current.signal.aborted) failed(cause);
  } finally {
    if (current === mutation) busy.value = false;
  }
}
function prepare(item: AdminPet, action: "publish" | "withdraw" | "delete") {
  if (busy.value) return;
  confirmation.value = { item, action };
  editorError.value = "";
  conflict.value = false;
}
async function changeStatus() {
  const value = confirmation.value;
  if (!value || busy.value || conflict.value) return;
  const current = new AbortController();
  mutation = current;
  busy.value = true;
  try {
    if (value.action === "publish")
      await adminApi.publishPet(
        value.item.id,
        value.item.revision,
        current.signal,
      );
    else if (value.action === "withdraw")
      await adminApi.withdrawPet(
        value.item.id,
        value.item.revision,
        current.signal,
      );
    else
      await adminApi.deletePet(
        value.item.id,
        value.item.revision,
        current.signal,
      );
    if (!alive || current.signal.aborted) return;
    confirmation.value = undefined;
    notice.value = `宠物已${actionLabel(value.action)}。已有聊天保存的宠物图片继续保留。`;
    await load();
  } catch (cause) {
    if (alive && !current.signal.aborted) failed(cause);
  } finally {
    if (mutation === current) busy.value = false;
  }
}
function refreshConflict() {
  if (busy.value) return;
  closeEditor();
  confirmation.value = undefined;
  conflict.value = false;
  void load();
}
onBeforeUnmount(() => {
  alive = false;
  generation++;
  request?.abort();
  contentRequest?.abort();
  mutation?.abort();
});
</script>

<template>
  <details class="admin-card admin-pet-manager" :open="opened" @toggle="toggle">
    <summary>聊天宠物管理</summary>
    <p class="pet-help">
      上传图片 → 保存草稿 →
      确认发布，用户即可在公共宠物中选择。已发布宠物可以直接改名；替换图片请先下架。
    </p>
    <div v-if="opened" class="pet-content">
      <div class="pet-toolbar">
        <button
          type="button"
          class="admin-button admin-button-primary pet-add-button"
          :disabled="busy"
          @click="openEditor()"
        >
          添加宠物
        </button>
        <ContentCreationGuide admin />
        <form class="pet-search" @submit.prevent="load(true)">
          <label class="admin-sr-only" for="admin-pet-search">搜索宠物</label>
          <input
            id="admin-pet-search"
            v-model="query"
            maxlength="60"
            type="search"
            placeholder="搜索宠物名称"
            :disabled="busy"
          />
          <button
            type="submit"
            class="admin-button"
            :disabled="loading || busy"
          >
            搜索
          </button>
        </form>
        <select
          v-model="status"
          aria-label="宠物发布状态"
          :disabled="busy"
          @change="load(true)"
        >
          <option value="">全部状态</option>
          <option value="draft">草稿</option>
          <option value="published">已发布</option>
          <option value="withdrawn">已下架</option>
        </select>
        <button
          type="button"
          class="admin-button"
          :disabled="loading || busy"
          @click="load()"
        >
          刷新宠物
        </button>
      </div>
      <p v-if="notice" class="admin-success-notice" role="status">
        {{ notice }}
      </p>
      <p v-if="error" class="admin-alert" role="alert">
        {{ error }}<button type="button" @click="load()">重试</button>
      </p>
      <p v-if="loading" role="status">正在读取宠物…</p>
      <p v-else-if="result && !result.items.length" role="status">
        没有找到宠物。可上传图片保存为草稿，再确认发布。
      </p>
      <div class="pet-grid">
        <article v-for="item in result?.items" :key="item.id" class="pet-card">
          <h3>{{ item.name }}</h3>
          <span
            >{{ item.source === "builtin" ? "内置 · " : ""
            }}{{ label(item.status) }} ·
            {{ item.layout === "atlas" ? "动作图集" : "静态图片" }}</span
          >
          <small
            >{{ item.width }} × {{ item.height }} ·
            {{ (item.byteSize / 1024).toFixed(1) }} KiB · 版本
            {{ item.revision }}</small
          >
          <div class="pet-actions">
            <button
              type="button"
              class="admin-button"
              :disabled="busy"
              @click="openEditor(item, true)"
            >
              预览宠物
            </button>
            <button
              v-if="item.status === 'published'"
              type="button"
              class="admin-button"
              :disabled="busy"
              @click="openEditor(item)"
            >
              修改名字
            </button>
            <button
              v-if="item.status === 'published' && item.source !== 'builtin'"
              type="button"
              class="admin-button"
              :disabled="busy"
              @click="prepare(item, 'withdraw')"
            >
              下架宠物
            </button>
            <template
              v-else-if="
                item.status !== 'published' && item.source !== 'builtin'
              "
              ><button
                type="button"
                class="admin-button"
                :disabled="busy"
                @click="openEditor(item)"
              >
                编辑宠物</button
              ><button
                type="button"
                class="admin-button admin-button-primary"
                :disabled="busy"
                @click="prepare(item, 'publish')"
              >
                发布宠物</button
              ><button
                type="button"
                class="admin-button admin-button-danger"
                :disabled="busy"
                @click="prepare(item, 'delete')"
              >
                删除宠物
              </button></template
            >
          </div>
        </article>
      </div>
      <footer v-if="result?.total" class="pet-toolbar">
        <span
          >共 {{ result.total }} 个宠物 · {{ page + 1 }} / {{ pages }} 页</span
        ><button
          type="button"
          class="admin-button"
          :disabled="page === 0 || loading || busy"
          @click="
            page--;
            load();
          "
        >
          上一页宠物</button
        ><button
          type="button"
          class="admin-button"
          :disabled="page + 1 >= pages || loading || busy"
          @click="
            page++;
            load();
          "
        >
          下一页宠物
        </button>
      </footer>
    </div>
    <AdminDialog
      v-if="editor"
      :title="
        readOnly
          ? '宠物预览'
          : renaming
            ? '修改宠物名字'
            : editing
              ? '编辑宠物'
              : '添加宠物'
      "
      :busy="busy"
      @close="closeEditor"
    >
      <form id="admin-pet-editor" class="pet-form" @submit.prevent="save">
        <p v-if="!renaming" class="pet-help">
          支持 PNG、JPEG、WebP。原图最多 10 MB，自动处理为 2 MiB、2048 × 2048
          像素以内。动作图集为 4 列 × 2 行，推荐 1536 × 768，保留透明背景。
        </p>
        <p v-else class="pet-help">
          {{
            builtin
              ? "保存后更新内置宠物名称。"
              : "保存后公共目录立即显示新名称。已有聊天保存的宠物名称保持原样。"
          }}
        </p>
        <div
          class="pet-preview"
          :class="{ 'pet-motion-preview': image && layout === 'atlas' }"
        >
          <ConversationPet
            v-if="image && layout === 'atlas'"
            :key="image"
            :pet-id="
              builtin && isConversationPetId(editing?.id)
                ? editing.id
                : undefined
            "
            :custom-pet="
              builtin
                ? undefined
                : { name: name.trim() || '宠物预览', image, layout: 'atlas' }
            "
          />
          <img v-else-if="image" :src="image" alt="宠物图片预览" /><span v-else
            >尚未读取图片</span
          >
        </div>
        <div v-if="!readOnly && !renaming" class="admin-form-field">
          <label for="admin-pet-layout">宠物类型</label>
          <select
            id="admin-pet-layout"
            v-model="layout"
            :disabled="busy || conflict"
            @change="changeLayout"
          >
            <option value="single">静态图片</option>
            <option value="atlas">八帧动作图集</option>
          </select>
        </div>
        <div class="admin-form-field">
          <label for="admin-pet-name">宠物名称</label
          ><input
            id="admin-pet-name"
            v-model="name"
            maxlength="60"
            :disabled="readOnly || busy || conflict"
          />
        </div>
        <div v-if="!readOnly && !renaming" class="admin-form-field">
          <label for="admin-pet-file">{{
            editing ? "替换宠物图片（可选）" : "选择宠物图片"
          }}</label
          ><input
            id="admin-pet-file"
            type="file"
            accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
            :disabled="busy || processing || conflict"
            @change="upload"
          />
        </div>
        <p v-if="processing" role="status">正在处理宠物图片…</p>
        <p v-if="editorError" class="admin-alert" role="alert">
          {{ editorError }}
        </p>
        <button
          v-if="conflict"
          type="button"
          class="admin-button"
          @click="refreshConflict"
        >
          关闭并刷新宠物
        </button>
      </form>
      <template #footer
        ><button
          type="button"
          class="admin-button"
          :disabled="busy"
          @click="closeEditor"
        >
          {{ readOnly ? "关闭" : "取消" }}</button
        ><button
          v-if="!readOnly"
          type="submit"
          form="admin-pet-editor"
          class="admin-button admin-button-primary"
          :disabled="busy || processing || conflict"
        >
          {{ busy ? "保存中…" : renaming ? "保存宠物名字" : "保存宠物草稿" }}
        </button></template
      >
    </AdminDialog>
    <AdminDialog
      v-if="confirmation"
      :title="`确认${actionLabel(confirmation.action)}宠物`"
      :busy="busy"
      @close="confirmation = undefined"
    >
      <p>
        确认{{ actionLabel(confirmation.action) }}「{{
          confirmation.item.name
        }}」？{{
          confirmation.action === "publish"
            ? "发布后所有用户都可在公共宠物目录选择，请先核对名称和图片。"
            : "将停止新的宠物选择；已有聊天保存的图片继续保留。"
        }}
      </p>
      <p v-if="editorError" class="admin-alert" role="alert">
        {{ editorError }}
      </p>
      <button
        v-if="conflict"
        type="button"
        class="admin-button"
        @click="refreshConflict"
      >
        关闭并刷新宠物
      </button>
      <template #footer
        ><button
          type="button"
          class="admin-button"
          :disabled="busy"
          @click="confirmation = undefined"
        >
          取消</button
        ><button
          type="button"
          class="admin-button admin-button-primary"
          :disabled="busy || conflict"
          @click="changeStatus"
        >
          确认{{ actionLabel(confirmation.action) }}宠物
        </button></template
      >
    </AdminDialog>
  </details>
</template>

<style scoped>
.admin-pet-manager {
  margin-block: 16px;
}
.admin-pet-manager[open] > summary {
  margin-bottom: 12px;
}
.pet-add-button {
  order: -1;
}
.admin-pet-manager summary {
  cursor: pointer;
  font-weight: 650;
}
.pet-content,
.pet-form {
  display: grid;
  gap: 14px;
  min-width: 0;
}
.pet-help {
  color: var(--admin-muted);
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.pet-toolbar,
.pet-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.pet-search {
  display: flex;
  flex: 1;
  gap: 8px;
  min-width: 0;
}
.pet-search input {
  flex: 1;
  width: 100%;
  min-width: 0;
}
.pet-search input,
.pet-toolbar select {
  padding: 9px 12px;
  border: 1px solid var(--admin-line);
  border-radius: 12px;
  background: var(--admin-panel);
  color: var(--admin-ink);
}
.pet-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(250px, 100%), 1fr));
  gap: 12px;
}
.pet-card {
  padding: 16px;
  border: 1px solid var(--admin-line);
  border-radius: 14px;
  display: grid;
  gap: 10px;
  min-width: 0;
}
.pet-card h3 {
  margin: 0;
  overflow-wrap: anywhere;
}
.pet-card small {
  color: var(--admin-muted);
}
.pet-preview {
  min-height: 150px;
  display: grid;
  place-items: center;
  border-radius: 14px;
  background: var(--admin-soft);
}
.pet-preview img {
  max-width: 100%;
  width: 200px;
  height: 200px;
  object-fit: contain;
}
.pet-motion-preview {
  position: relative;
  height: 220px;
  display: block;
  overflow: hidden;
}
.pet-form input {
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
}
.pet-form select {
  width: 100%;
  min-width: 0;
  min-height: 46px;
  padding: 11px 14px;
  border: 1px solid var(--admin-line);
  border-radius: 15px;
  background: var(--admin-soft);
  color: var(--admin-ink);
  font: inherit;
}
@media (max-width: 400px) {
  .pet-add-button {
    width: 100%;
  }
  .pet-search {
    flex-basis: 100%;
  }
  .pet-toolbar select {
    width: 100%;
  }
}
</style>
