<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import {
  ChevronLeft,
  ChevronRight,
  Megaphone,
  Plus,
  RefreshCw,
} from "lucide-vue-next";
import { adminApi } from "../api";
import { adminSession } from "../session";
import type {
  AdminAnnouncement,
  AdminAnnouncementInput,
  AdminAnnouncementsPage,
} from "../types";
import AdminDialog from "../components/AdminDialog.vue";
import AdminState from "../components/AdminState.vue";

const result = ref<AdminAnnouncementsPage | null>(null);
const page = ref(0);
const loading = ref(false);
const error = ref("");
const notice = ref("");
const editorOpen = ref(false);
const editingId = ref<string | null>(null);
const showPreview = ref(false);
const preview = ref<AdminAnnouncement | null>(null);
const confirm = ref<{
  item: AdminAnnouncement;
  action: "publish" | "withdraw";
} | null>(null);
const busy = ref(false);
const superAdmin = computed(
  () => adminSession.identity?.role === "super_admin",
);
const restricted = (item: AdminAnnouncement) =>
  !!(item.dailyReminder || item.sponsorship);
const canManage = (item: AdminAnnouncement) =>
  superAdmin.value || !restricted(item);
const mutationError = ref("");
const draft = reactive({
  title: "",
  content: "",
  level: "info" as "info" | "important",
  actionLabel: "",
  actionUrl: "",
  dailyReminder: false,
  sponsorship: false,
});
let request: AbortController | undefined;
let mutation: AbortController | undefined;
let alive = true;

function safeUrl(value: string | null) {
  if (
    !value ||
    /\s/u.test(value) ||
    Array.from(value).some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    })
  )
    return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : "";
  } catch {
    return "";
  }
}
const draftUrl = computed(() => safeUrl(draft.actionUrl.trim()));
function date(value: string | null) {
  if (!value) return "尚未发布";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "时间暂不可用";
  return new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Shanghai",
  }).format(parsed);
}
async function load() {
  request?.abort();
  const current = new AbortController();
  request = current;
  loading.value = true;
  error.value = "";
  try {
    const response = await adminApi.announcements(
      page.value,
      20,
      current.signal,
    );
    if (!alive || current.signal.aborted) return;
    if (page.value > 0 && page.value >= response.totalPages) {
      page.value = Math.max(0, response.totalPages - 1);
      return;
    }
    result.value = response;
  } catch (cause) {
    if (alive && !current.signal.aborted)
      error.value =
        cause instanceof Error ? cause.message : "公告列表暂时无法加载。";
  } finally {
    if (request === current) loading.value = false;
  }
}
function openEditor(item?: AdminAnnouncement) {
  if (busy.value || item?.published || (item && !canManage(item))) return;
  editingId.value = item?.id ?? null;
  Object.assign(draft, {
    title: item?.title ?? "",
    content: item?.content ?? "",
    level: item?.level ?? "info",
    actionLabel: item?.actionLabel ?? "",
    actionUrl: item?.actionUrl ?? "",
    dailyReminder: item?.dailyReminder ?? false,
    sponsorship: false,
  });
  showPreview.value = false;
  mutationError.value = "";
  editorOpen.value = true;
}
function closeEditor() {
  if (busy.value) return;
  editorOpen.value = false;
  mutationError.value = "";
}
function input(): AdminAnnouncementInput {
  if (!superAdmin.value && (draft.dailyReminder || draft.sponsorship))
    throw new Error("仅超级管理员可创建或修改常驻公告。");
  const title = draft.title.trim();
  const content = draft.content.trim();
  const actionLabel = draft.actionLabel.trim();
  const actionUrl = draft.actionUrl.trim();
  if (!title || title.length > 100)
    throw new Error("请填写 1–100 字的公告标题。");
  if (!content || content.length > 10000)
    throw new Error("请填写 1–10000 字的公告正文。");
  if (!!actionLabel !== !!actionUrl || actionLabel.length > 30)
    throw new Error(
      "按钮文字与链接需要同时填写，文字最多 30 字；不需要按钮时请全部留空。",
    );
  if (actionUrl && (actionUrl.length > 2048 || !safeUrl(actionUrl)))
    throw new Error(
      "按钮链接需要是有效的 HTTPS 地址，且不能包含账号、密码、空白或控制字符。",
    );
  return {
    title,
    content,
    level: draft.level,
    actionLabel: actionLabel || null,
    actionUrl: actionUrl || null,
    dailyReminder: draft.dailyReminder,
    sponsorship: draft.sponsorship,
  };
}
async function save() {
  if (busy.value) return;
  mutationError.value = "";
  let value: AdminAnnouncementInput;
  try {
    value = input();
  } catch (cause) {
    mutationError.value =
      cause instanceof Error ? cause.message : "请检查公告内容。";
    return;
  }
  const current = new AbortController();
  mutation = current;
  busy.value = true;
  try {
    if (editingId.value)
      await adminApi.updateAnnouncement(editingId.value, value, current.signal);
    else await adminApi.createAnnouncement(value, current.signal);
    if (!alive || current.signal.aborted) return;
    editorOpen.value = false;
    notice.value = "草稿已保存，确认发布后用户才会收到。";
    if (page.value !== 0) page.value = 0;
    else void load();
  } catch (cause) {
    if (alive && !current.signal.aborted)
      mutationError.value =
        cause instanceof Error ? cause.message : "草稿未保存，请重试。";
  } finally {
    if (mutation === current) busy.value = false;
  }
}
function prepare(item: AdminAnnouncement, action: "publish" | "withdraw") {
  if (busy.value || (action === "publish" && !canManage(item))) return;
  mutationError.value = "";
  confirm.value = { item, action };
}
function cancelConfirm() {
  if (busy.value) return;
  confirm.value = null;
  mutationError.value = "";
}
async function changeStatus() {
  const change = confirm.value;
  if (!change || busy.value) return;
  if (change.action === "publish" && !canManage(change.item)) {
    mutationError.value = "仅超级管理员可发布常驻公告。";
    return;
  }
  const current = new AbortController();
  mutation = current;
  busy.value = true;
  mutationError.value = "";
  try {
    if (change.action === "publish")
      await adminApi.publishAnnouncement(change.item.id, current.signal);
    else await adminApi.withdrawAnnouncement(change.item.id, current.signal);
    if (!alive || current.signal.aborted) return;
    confirm.value = null;
    notice.value =
      change.action === "publish"
        ? "公告已发布，用户可在软件中接收和阅读。"
        : "公告已撤下，用户将不再看到这条公告。";
    void load();
  } catch (cause) {
    if (alive && !current.signal.aborted)
      mutationError.value =
        cause instanceof Error ? cause.message : "操作未完成，请刷新后重试。";
  } finally {
    if (mutation === current) busy.value = false;
  }
}
watch(page, load, { immediate: true });
onBeforeUnmount(() => {
  alive = false;
  request?.abort();
  mutation?.abort();
});
</script>

<template>
  <div class="admin-page announcements-page" :aria-busy="loading">
    <header class="admin-page-heading">
      <div>
        <p class="admin-eyebrow">与用户沟通</p>
        <h1>公告管理</h1>
      </div>
      <div class="announcement-toolbar">
        <button
          type="button"
          class="admin-icon-button"
          aria-label="刷新公告列表"
          :disabled="loading || busy"
          @click="load"
        >
          <RefreshCw :size="20" :class="{ 'admin-spin': loading }" />
        </button>
        <button
          type="button"
          class="admin-button admin-button-primary"
          :disabled="busy"
          @click="openEditor()"
        >
          <Plus :size="17" />写公告
        </button>
      </div>
    </header>
    <p class="announcement-help">
      先保存草稿，预览并核对内容后发布。已发布公告需先撤下才能修改。
    </p>
    <p v-if="notice" class="admin-success-notice" role="status">{{ notice }}</p>
    <div v-if="error && result" class="admin-alert" role="alert">
      {{ error }} 当前显示上次加载的结果。<button type="button" @click="load">
        重试
      </button>
    </div>
    <AdminState v-if="loading && !result" kind="loading" title="正在读取公告" />
    <AdminState
      v-else-if="error && !result"
      kind="error"
      title="公告暂时无法加载"
      :message="error"
      @retry="load"
    />
    <section
      v-else-if="result && !result.items.length"
      class="admin-card announcement-empty"
      role="status"
    >
      <Megaphone :size="30" />
      <h2>还没有公告</h2>
      <p>发布版本通知、维护提醒或使用说明，让用户及时了解变化。</p>
      <button type="button" class="admin-button" @click="openEditor()">
        写第一条公告
      </button>
    </section>
    <div v-if="result?.items.length" class="announcement-list">
      <article
        v-for="item in result.items"
        :key="item.id"
        class="admin-card announcement-item"
      >
        <div class="announcement-meta">
          <span
            class="announcement-status"
            :class="{ published: item.published }"
            >{{ item.published ? "已发布" : "草稿" }}</span
          ><span
            v-if="item.level === 'important'"
            class="announcement-important"
            >重要</span
          ><time :datetime="item.updatedAt">{{
            item.published
              ? "发布于 " + date(item.publishedAt)
              : "更新于 " + date(item.updatedAt)
          }}</time>
        </div>
        <h2>{{ item.title }}</h2>
        <p
          v-if="item.dailyReminder || item.sponsorship"
          class="announcement-help"
        >
          <span v-if="item.dailyReminder">常驻公告 · 每天提醒一次</span>
        </p>
        <p class="announcement-excerpt">{{ item.content }}</p>
        <div class="announcement-actions">
          <button type="button" class="admin-button" @click="preview = item">
            预览</button
          ><button
            v-if="!item.published && canManage(item)"
            type="button"
            class="admin-button"
            :disabled="busy"
            @click="openEditor(item)"
          >
            编辑草稿</button
          ><button
            v-if="!item.published && canManage(item)"
            type="button"
            class="admin-button admin-button-primary"
            :disabled="busy"
            @click="prepare(item, 'publish')"
          >
            发布</button
          ><button
            v-else-if="item.published"
            type="button"
            class="admin-button"
            :disabled="busy"
            @click="prepare(item, 'withdraw')"
          >
            撤下公告
          </button>
        </div>
        <p v-if="!canManage(item)" class="announcement-help">
          仅超级管理员可编辑和发布常驻公告。
        </p>
      </article>
      <footer class="admin-pagination">
        <span
          >共 {{ result?.total ?? 0 }} 条公告 · 第 {{ page + 1 }} /
          {{ Math.max(1, result?.totalPages ?? 0) }} 页</span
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
            :disabled="page + 1 >= (result?.totalPages ?? 0) || loading || busy"
            @click="page++"
          >
            下一页<ChevronRight :size="17" />
          </button>
        </div>
      </footer>
    </div>

    <AdminDialog
      v-if="editorOpen"
      class="announcement-dialog"
      :title="editingId ? '编辑公告草稿' : '写公告'"
      :busy="busy"
      @close="closeEditor"
    >
      <form
        id="announcement-editor"
        class="announcement-form"
        @submit.prevent="save"
      >
        <div class="admin-form-field">
          <label for="announcement-title">标题</label
          ><input
            id="announcement-title"
            v-model="draft.title"
            maxlength="100"
            required
            placeholder="例如：正式版本现已开放下载"
            :disabled="busy"
          />
        </div>
        <div class="admin-form-field">
          <label for="announcement-level">提醒级别</label
          ><select
            id="announcement-level"
            v-model="draft.level"
            :disabled="busy"
          >
            <option value="info">普通公告</option>
            <option value="important">重要公告</option>
          </select>
        </div>
        <div class="admin-form-field">
          <label for="announcement-content"
            >正文 <small>{{ draft.content.length }} / 10000</small></label
          ><textarea
            id="announcement-content"
            v-model="draft.content"
            maxlength="10000"
            required
            rows="9"
            placeholder="写清楚发生了什么、用户需要做什么。支持换行，使用纯文本显示。"
            :disabled="busy"
          />
        </div>
        <div class="announcement-link-fields">
          <div class="admin-form-field">
            <label for="announcement-action-label">按钮文字（可选）</label
            ><input
              id="announcement-action-label"
              v-model="draft.actionLabel"
              maxlength="30"
              placeholder="前往官网下载"
              :disabled="busy"
            />
          </div>
          <div class="admin-form-field">
            <label for="announcement-action-url">按钮链接（HTTPS）</label
            ><input
              id="announcement-action-url"
              v-model="draft.actionUrl"
              maxlength="2048"
              type="url"
              inputmode="url"
              placeholder="https://app.example.org/"
              :disabled="busy"
            />
          </div>
        </div>
        <div v-if="superAdmin" class="announcement-options">
          <label class="announcement-option" for="announcement-daily-reminder">
            <input
              id="announcement-daily-reminder"
              v-model="draft.dailyReminder"
              type="checkbox"
              :disabled="busy"
            />
            <span
              ><strong>常驻公告</strong
              ><small
                >用户每天首次打开时弹窗提醒一次，已读后仍会按天提醒。多条常驻公告以最近发布的一条为准。</small
              ></span
            >
          </label>
        </div>
        <p v-else class="announcement-help">
          常驻公告仅限超级管理员设置和发布。
        </p>
        <p class="announcement-help">
          按钮文字与链接需一起填写；不添加按钮时留空。
        </p>
        <button
          type="button"
          class="announcement-preview-toggle"
          :aria-expanded="showPreview"
          @click="showPreview = !showPreview"
        >
          {{ showPreview ? "收起预览" : "预览效果" }}
        </button>
        <section
          v-if="showPreview"
          class="announcement-preview"
          aria-label="公告预览"
        >
          <span
            v-if="draft.level === 'important'"
            class="announcement-important"
            >重要公告</span
          >
          <h3>{{ draft.title.trim() || "公告标题" }}</h3>
          <p>{{ draft.content.trim() || "公告正文将显示在这里。" }}</p>
          <a
            v-if="draftUrl && draft.actionLabel.trim()"
            :href="draftUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="announcement-link"
            >{{ draft.actionLabel.trim() }}</a
          >
        </section>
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
          form="announcement-editor"
          class="admin-button admin-button-primary"
          :disabled="busy"
        >
          {{ busy ? "正在保存…" : "保存草稿" }}
        </button></template
      >
    </AdminDialog>
    <AdminDialog
      v-if="preview"
      class="announcement-dialog"
      title="公告预览"
      @close="preview = null"
      ><article class="announcement-preview">
        <span
          v-if="preview.level === 'important'"
          class="announcement-important"
          >重要公告</span
        >
        <h3>{{ preview.title }}</h3>
        <p>{{ preview.content }}</p>
        <a
          v-if="safeUrl(preview.actionUrl) && preview.actionLabel"
          :href="safeUrl(preview.actionUrl)"
          target="_blank"
          rel="noopener noreferrer"
          class="announcement-link"
          >{{ preview.actionLabel }}</a
        >
      </article></AdminDialog
    >
    <AdminDialog
      v-if="confirm"
      class="announcement-dialog"
      :title="
        confirm.action === 'publish' ? '发布这条公告？' : '撤下这条公告？'
      "
      :busy="busy"
      @close="cancelConfirm"
    >
      <p>
        {{
          confirm.action === "publish"
            ? "发布后，已登录用户会在软件中收到这条公告。请再次核对正文和链接。"
            : "撤下后，用户将无法继续查看这条公告。你可以修改草稿后重新发布。"
        }}
      </p>
      <article class="announcement-preview">
        <span
          v-if="confirm.item.level === 'important'"
          class="announcement-important"
          >重要公告</span
        >
        <h3>{{ confirm.item.title }}</h3>
        <p>{{ confirm.item.content }}</p>
        <a
          v-if="safeUrl(confirm.item.actionUrl) && confirm.item.actionLabel"
          :href="safeUrl(confirm.item.actionUrl)"
          target="_blank"
          rel="noopener noreferrer"
          class="announcement-link"
          >{{ confirm.item.actionLabel }}</a
        >
      </article>
      <p v-if="mutationError" class="admin-alert" role="alert">
        {{ mutationError }}
      </p>
      <template #footer
        ><button
          type="button"
          class="admin-button"
          :disabled="busy"
          @click="cancelConfirm"
        >
          取消</button
        ><button
          type="button"
          class="admin-button admin-button-primary"
          :disabled="busy"
          @click="changeStatus"
        >
          {{
            busy
              ? "正在处理…"
              : confirm.action === "publish"
                ? "确认发布"
                : "确认撤下"
          }}
        </button></template
      >
    </AdminDialog>
  </div>
</template>

<style scoped>
.announcement-options {
  display: grid;
  gap: 14px;
}
.announcement-option {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  cursor: pointer;
}
.announcement-option input {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  margin-top: 3px;
  accent-color: var(--admin-accent);
}
.announcement-option strong,
.announcement-option small {
  display: block;
}
.announcement-option small {
  margin-top: 5px;
  color: var(--admin-muted);
  font-size: 12px;
  line-height: 1.7;
}
.announcement-dialog[open] {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  max-height: calc(100dvh - 28px);
}
.announcement-dialog :deep(.admin-dialog-heading),
.announcement-dialog :deep(.admin-dialog-footer) {
  flex: 0 0 auto;
}
.announcement-dialog :deep(.admin-dialog-body) {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  flex: 1 1 auto;
}
.announcement-toolbar,
.announcement-actions,
.announcement-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.announcement-help {
  color: var(--admin-muted);
  font-size: 13px;
  line-height: 1.7;
}
.announcements-page > .announcement-help {
  margin: -10px 0 20px;
}
.announcement-list {
  display: grid;
  gap: 16px;
  min-width: 0;
}
.announcement-item {
  min-width: 0;
  display: grid;
  gap: 15px;
}
.announcement-meta {
  color: var(--admin-muted);
  font-size: 12px;
}
.announcement-meta time {
  margin-left: auto;
}
.announcement-status,
.announcement-important {
  display: inline-flex;
  width: fit-content;
  border-radius: 6px;
  padding: 3px 8px;
  font-size: 12px;
  background: var(--admin-soft);
  color: #666275;
}
.announcement-status.published {
  background: #e8f4ee;
  color: #23724c;
}
.announcement-important {
  background: #fff1e7;
  color: #a45417;
}
.announcement-item h2,
.announcement-preview h3 {
  font-size: 18px;
  overflow-wrap: anywhere;
}
.announcement-excerpt {
  color: var(--admin-muted);
  line-height: 1.8;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.announcement-actions {
  justify-content: flex-end;
}
.announcement-empty {
  display: grid;
  justify-items: center;
  gap: 14px;
  text-align: center;
  padding-block: 45px;
  color: var(--admin-muted);
}
.announcement-empty h2 {
  color: var(--admin-ink);
  font-size: 18px;
}
.announcement-form {
  display: grid;
  gap: 18px;
}
.announcement-form label {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
}
.announcement-form label small {
  color: var(--admin-muted);
  font-size: 11px;
  font-weight: 400;
}
.announcement-form textarea,
.announcement-form select {
  width: 100%;
  padding: 12px 13px;
  border: 1px solid var(--admin-line);
  border-radius: 10px;
  background: #fff;
  color: var(--admin-ink);
  font: inherit;
  line-height: 1.65;
}
.announcement-form textarea {
  resize: vertical;
  min-height: 160px;
  max-height: 45dvh;
}
.announcement-form select {
  min-height: 45px;
}
.announcement-form textarea:focus,
.announcement-form select:focus {
  border-color: var(--admin-blue);
  outline: 2px solid #117af521;
}
.announcement-link-fields {
  display: grid;
  grid-template-columns: 1fr 1.5fr;
  gap: 14px;
}
.announcement-preview-toggle {
  justify-self: start;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--admin-blue);
  font: inherit;
}
.announcement-preview {
  display: grid;
  gap: 14px;
  min-width: 0;
  margin-top: 16px;
  padding: 18px;
  border: 1px solid var(--admin-line);
  border-radius: 12px;
  background: var(--admin-panel);
}
.announcement-preview p {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.85;
  color: #525662;
}
.announcement-link {
  width: fit-content;
  max-width: 100%;
  padding: 9px 13px;
  border-radius: 8px;
  background: #e8f0fd;
  color: var(--admin-blue);
  overflow-wrap: anywhere;
}
@media (max-width: 760px) {
  .announcement-link-fields {
    grid-template-columns: minmax(0, 1fr);
  }
  .announcement-meta time {
    flex-basis: 100%;
    margin-left: 0;
  }
  .announcement-toolbar {
    gap: 8px;
  }
  .announcement-toolbar .admin-button {
    min-width: 0;
    padding-inline: 12px;
  }
  .announcement-actions .admin-button {
    flex: 1;
    padding-inline: 9px;
    min-width: 0;
  }
  .announcement-preview {
    padding: 14px;
  }
}
</style>
