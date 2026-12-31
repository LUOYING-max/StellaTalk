<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { Download, LoaderCircle, RefreshCw, Trash2, X } from "lucide-vue-next";
import { activeAccountId, db, type StellaDatabase } from "../../../data/db";
import { repository } from "../../../data/repositories";
import { authState } from "../../../core/auth/session";
import {
  downloadStickerPack,
  installedStickerPacks,
  loadStickerPackCatalog,
  stickerPackUrl,
  type InstalledStickerPack,
  type StickerPack,
} from "../../../core/media/sticker-packs";

defineProps<{ disabled: boolean }>();
const catalog = ref<StickerPack[]>([]);
const installed = ref<(InstalledStickerPack & { cover?: string })[]>([]);
const loading = ref(false),
  notice = ref(""),
  downloading = ref("");
const progress = ref(""),
  confirmDelete = ref("");
let active = true,
  generation = 0;
let catalogRequest: AbortController | undefined;
let downloadRequest: AbortController | undefined;
let covers: string[] = [];
const installedById = computed(
  () => new Map(installed.value.map((pack) => [pack.id, pack])),
);
function scope() {
  const database = db.media.db as StellaDatabase;
  const token = authState.accessToken,
    account = activeAccountId(),
    version = generation;
  return {
    database,
    current: () =>
      active &&
      version === generation &&
      database === db.media.db &&
      token === authState.accessToken &&
      account === activeAccountId(),
  };
}
async function loadInstalled(selected = scope()) {
  const packs = await installedStickerPacks(selected.database);
  const next: typeof installed.value = [],
    urls: string[] = [];
  try {
    for (const pack of packs) {
      const media = await selected.database.media.get(pack.mediaId);
      const cover = media ? URL.createObjectURL(media.blob) : undefined;
      if (cover) urls.push(cover);
      next.push({ ...pack, cover });
    }
    if (!selected.current()) {
      urls.forEach((url) => URL.revokeObjectURL(url));
      return;
    }
    covers.forEach((url) => URL.revokeObjectURL(url));
    covers = urls;
    installed.value = next;
  } catch (cause) {
    urls.forEach((url) => URL.revokeObjectURL(url));
    throw cause;
  }
}
async function refresh() {
  catalogRequest?.abort();
  const request = new AbortController();
  catalogRequest = request;
  const selected = scope();
  loading.value = true;
  notice.value = "";
  try {
    const packs = await loadStickerPackCatalog(request.signal);
    if (selected.current() && !request.signal.aborted) catalog.value = packs;
  } catch (cause) {
    if (selected.current() && !request.signal.aborted)
      notice.value =
        cause instanceof Error
          ? cause.message
          : "表情包库暂时不可用，已下载的表情仍可使用。";
  } finally {
    if (selected.current() && catalogRequest === request) loading.value = false;
  }
}
async function download(pack: StickerPack) {
  if (downloading.value) return;
  const selected = scope(),
    request = new AbortController();
  downloadRequest = request;
  downloading.value = pack.id;
  progress.value = `0 / ${pack.itemCount}`;
  notice.value = "";
  confirmDelete.value = "";
  try {
    await downloadStickerPack(pack, {
      signal: request.signal,
      current: selected.current,
      onProgress: (done, total) => {
        if (selected.current()) progress.value = `${done} / ${total}`;
      },
    });
    if (!selected.current()) return;
    await loadInstalled(selected);
    if (selected.current())
      notice.value = `「${pack.name}」已下载，可在“我的表情”中使用。`;
  } catch (cause) {
    if (selected.current())
      notice.value = request.signal.aborted
        ? "已取消下载，原有表情包仍保留。"
        : cause instanceof Error
          ? cause.message
          : "下载失败，请重试。";
  } finally {
    if (downloadRequest === request) {
      downloading.value = "";
      progress.value = "";
      downloadRequest = undefined;
    }
  }
}
async function remove(pack: InstalledStickerPack) {
  if (downloading.value) return;
  if (confirmDelete.value !== pack.id) {
    confirmDelete.value = pack.id;
    return;
  }
  const selected = scope();
  try {
    await repository.removeStickerPack(pack.id, selected);
    if (!selected.current()) return;
    await loadInstalled(selected);
    if (selected.current()) {
      confirmDelete.value = "";
      notice.value = `已删除「${pack.name}」，聊天记录中的表情仍保留。`;
    }
  } catch (cause) {
    if (selected.current())
      notice.value =
        cause instanceof Error ? cause.message : "删除失败，请重试。";
  }
}
function size(bytes: number) {
  return bytes < 1024 * 1024
    ? `${Math.ceil(bytes / 1024)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
function isComplete(pack: StickerPack) {
  const local = installedById.value.get(pack.id);
  return (
    !!local &&
    local.revision >= pack.revision &&
    local.itemCount >= pack.itemCount
  );
}
watch(
  [() => authState.accessToken, () => authState.user?.id],
  () => {
    generation++;
    catalogRequest?.abort();
    downloadRequest?.abort();
    downloading.value = "";
    installed.value = [];
    catalog.value = [];
    confirmDelete.value = "";
    const selected = scope();
    void loadInstalled(selected).catch(() => {
      if (selected.current()) notice.value = "已下载表情包读取失败。";
    });
    void refresh();
  },
  { immediate: true, flush: "sync" },
);
onBeforeUnmount(() => {
  active = false;
  generation++;
  catalogRequest?.abort();
  downloadRequest?.abort();
  covers.forEach((url) => URL.revokeObjectURL(url));
  covers = [];
});
</script>

<template>
  <section class="pack-library" aria-label="表情包库">
    <header>
      <strong>表情包库</strong><span>下载后离线使用</span>
      <button
        type="button"
        aria-label="刷新表情包库"
        :disabled="loading || !!downloading"
        @click="refresh"
      >
        <RefreshCw :size="15" :class="{ spin: loading }" />
      </button>
    </header>
    <p v-if="notice" class="pack-notice" role="status">{{ notice }}</p>
    <div v-if="downloading" class="pack-progress" role="status">
      <LoaderCircle :size="14" class="spin" />正在下载 {{ progress
      }}<button
        type="button"
        aria-label="取消下载表情包"
        @click="downloadRequest?.abort()"
      >
        <X :size="14" />取消
      </button>
    </div>
    <div class="pack-scroll">
      <template v-if="installed.length">
        <h3>已下载 · {{ installed.length }} 套</h3>
        <article
          v-for="pack in installed"
          :key="pack.id"
          class="pack-card installed-pack"
        >
          <img v-if="pack.cover" :src="pack.cover" :alt="pack.name" />
          <div class="pack-info">
            <strong>{{ pack.name }}</strong
            ><small v-if="pack.totalItems && pack.itemCount < pack.totalItems"
              >本机保留 {{ pack.itemCount }} /
              {{ pack.totalItems }} 个表情</small
            ><small v-else>{{ pack.itemCount }} 个表情 · 已存本机</small>
          </div>
          <div class="pack-delete-actions">
            <button
              type="button"
              :aria-label="`${confirmDelete === pack.id ? '确认删除' : '删除表情包'} ${pack.name}`"
              :disabled="!!downloading"
              @click="remove(pack)"
            >
              <Trash2 :size="14" />{{
                confirmDelete === pack.id ? "确认删除" : "删除"
              }}</button
            ><button
              v-if="confirmDelete === pack.id"
              type="button"
              aria-label="取消删除表情包"
              @click="confirmDelete = ''"
            >
              取消
            </button>
          </div>
        </article>
        <p class="pack-hint">删除只移除本机这一套，已发送的聊天表情会保留。</p>
      </template>
      <h3>可下载表情包</h3>
      <article v-for="pack in catalog" :key="pack.id" class="pack-card">
        <img
          :src="stickerPackUrl(pack.coverUrl)"
          :alt="pack.name"
          loading="lazy"
          referrerpolicy="no-referrer"
        />
        <div class="pack-info">
          <strong>{{ pack.name }}</strong
          ><small>{{ pack.itemCount }} 个 · {{ size(pack.byteSize) }}</small>
          <p>{{ pack.description }}</p>
        </div>
        <button
          type="button"
          :disabled="disabled || !!downloading || isComplete(pack)"
          :aria-label="`下载表情包 ${pack.name}`"
          @click="download(pack)"
        >
          <Download :size="14" />{{
            isComplete(pack)
              ? "已下载"
              : installedById.get(pack.id)?.revision === pack.revision
                ? "补全"
                : installedById.has(pack.id)
                  ? "更新"
                  : "下载"
          }}
        </button>
      </article>
      <p v-if="loading && !catalog.length" class="pack-hint">
        正在读取服务器表情包…
      </p>
      <p v-else-if="!catalog.length" class="pack-hint">
        暂无可下载表情包，可稍后刷新。
      </p>
    </div>
  </section>
</template>

<style scoped>
.pack-library {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  color: var(--ink);
}
header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  flex-shrink: 0;
}
header strong {
  font-size: 12px;
  font-weight: 500;
}
header span {
  flex: 1;
  color: var(--muted);
  font-size: 10px;
}
button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 30px;
  padding: 5px 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--panel);
  color: var(--ink);
  font-size: 10px;
  flex-shrink: 0;
}
button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.pack-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 12px 12px;
}
h3 {
  font-size: 10px;
  color: var(--muted);
  font-weight: 500;
  margin: 8px 0;
}
.pack-card {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 0;
  border-bottom: 1px solid var(--line);
  min-width: 0;
}
.pack-card > img {
  width: 46px;
  height: 46px;
  object-fit: contain;
  border-radius: 6px;
  flex-shrink: 0;
  background: var(--panel);
}
.pack-info {
  flex: 1;
  min-width: 0;
}
.pack-info strong {
  display: block;
  font-size: 11px;
  font-weight: 500;
  overflow-wrap: anywhere;
}
.pack-info small {
  display: block;
  color: var(--muted);
  font-size: 10px;
  margin-top: 4px;
}
.pack-info p {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.5;
  margin: 4px 0 0;
  overflow-wrap: anywhere;
}
.pack-hint,
.pack-notice {
  font-size: 10px;
  line-height: 1.6;
  color: var(--muted);
  margin: 6px 0;
}
.pack-notice {
  color: var(--accent);
  margin: 0;
  padding: 0 12px 6px;
  max-height: 45px;
  overflow-y: auto;
  flex-shrink: 0;
}
.pack-progress {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 10px;
  padding: 0 12px 6px;
  flex-shrink: 0;
}
.pack-progress button {
  margin-left: auto;
}
.pack-delete-actions {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.pack-delete-actions button:first-child {
  color: var(--danger);
}
</style>
