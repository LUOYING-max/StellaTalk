<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import {
  Palette,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
} from "lucide-vue-next";
import AdminDialog from "../components/AdminDialog.vue";
import ContentCreationGuide from "../../components/ContentCreationGuide.vue";
import BackgroundMedia from "../../components/BackgroundMedia.vue";
import { catalogApi, type CatalogItem } from "../catalog-api";
import { AdminApiError } from "../http";
import { isPersonalityPreset, type CatalogKind } from "../../core/catalog";
import {
  PERSONALITY_AUDIENCES,
  PERSONALITY_CATEGORIES,
  type PersonalityPreset,
} from "../../data/personalities";
import {
  createCustomTheme,
  getThemeVariables,
  isCustomTheme,
  parseThemeFile,
  THEME_FILE_MAX_BYTES,
  type CustomTheme,
} from "../../core/themes";
import {
  prepareBackground,
  BACKGROUND_ACCEPT,
  isVideoBackground,
} from "../../core/media/background";

const kind = ref<CatalogKind>("personalities");
const items = ref<CatalogItem[]>([]);
const query = ref("");
const status = ref("");
const themesExpanded = ref(false);
const loading = ref(false);
const busy = ref(false);
const error = ref("");
const notice = ref("");
const editing = ref<CatalogItem>();
const personality = ref<PersonalityPreset>();
const theme = ref<CustomTheme>();
const editorError = ref("");
const conflict = ref(false);
const confirmation = ref<{
  item: CatalogItem;
  action: "publish" | "withdraw" | "delete";
}>();
let alive = true;
let request: AbortController | undefined;
let mutation: AbortController | undefined;
let generation = 0;
const noun = computed(() => (kind.value === "personalities" ? "性格" : "主题"));
const editorOpened = computed(() => !!personality.value || !!theme.value);
const filtered = computed(() =>
  items.value.filter(
    (item) =>
      (!status.value || item.status === status.value) &&
      `${item.name} ${"genre" in item.payload ? item.payload.genre : item.payload.author || ""}`
        .toLocaleLowerCase()
        .includes(query.value.trim().toLocaleLowerCase()),
  ),
);
const visible = computed(() =>
  kind.value === "themes" && !themesExpanded.value
    ? filtered.value.slice(0, 4)
    : filtered.value,
);
const publishedCount = computed(
  () => items.value.filter((item) => item.available).length,
);
const labels = { draft: "草稿", published: "已发布", withdrawn: "已下架" };
const actionLabels = { publish: "发布", withdraw: "下架", delete: "删除" };
const colorFields: { key: keyof CustomTheme["colors"]; label: string }[] = [
  { key: "background", label: "背景" },
  { key: "text", label: "文字" },
  { key: "accent", label: "主色" },
  { key: "panel", label: "面板" },
  { key: "userBubble", label: "我的气泡" },
  { key: "assistantBubble", label: "伙伴气泡" },
  { key: "muted", label: "次要文字" },
  { key: "onAccent", label: "主色文字" },
  { key: "border", label: "边框" },
  { key: "sidebar", label: "侧栏" },
];
const themeVariables = computed(() => {
  if (!theme.value) return {};
  try {
    return getThemeVariables({
      ...theme.value,
      name: theme.value.name.trim() || "新主题",
    });
  } catch {
    return {};
  }
});
const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : "操作未完成，请重试。";
async function load() {
  request?.abort();
  const current = new AbortController();
  request = current;
  loading.value = true;
  error.value = "";
  try {
    const result = await catalogApi.list(kind.value, current.signal);
    if (alive && !current.signal.aborted) items.value = result;
  } catch (cause) {
    if (alive && !current.signal.aborted) error.value = message(cause);
  } finally {
    if (current === request) loading.value = false;
  }
}
function switchKind(value: CatalogKind) {
  if (kind.value === value || busy.value) return;
  kind.value = value;
  items.value = [];
  query.value = "";
  status.value = "";
  notice.value = "";
  void load();
}
function open(item?: CatalogItem) {
  if (busy.value) return;
  generation++;
  editing.value = item;
  editorError.value = "";
  conflict.value = false;
  const copy = item
    ? (JSON.parse(JSON.stringify(item.payload)) as CatalogItem["payload"])
    : undefined;
  if (kind.value === "personalities") {
    personality.value = (copy as PersonalityPreset | undefined) ?? {
      id: `personality-${crypto.randomUUID()}`,
      name: "",
      audience: "male",
      category: "modern",
      genre: "日常陪伴",
      avatar: "✨",
      tagline: "",
      description: "",
      systemPrompt: "",
      temperature: 0.7,
    };
  } else
    theme.value = (copy as CustomTheme | undefined) ?? {
      ...createCustomTheme(),
      name: "",
    };
}
function close() {
  if (busy.value) return;
  generation++;
  personality.value = undefined;
  theme.value = undefined;
  editing.value = undefined;
  editorError.value = "";
}
function failed(cause: unknown) {
  conflict.value =
    cause instanceof AdminApiError &&
    ["CATALOG_CONFLICT", "CATALOG_PUBLISHED"].includes(cause.code);
  editorError.value = message(cause);
}
async function save() {
  if (busy.value || conflict.value) return;
  let payload: CatalogItem["payload"];
  if (personality.value) {
    payload = {
      ...personality.value,
      name: personality.value.name.trim(),
      description:
        personality.value.description.trim() ||
        `${personality.value.name.trim()}：${personality.value.tagline.trim()}`,
    };
    if (!isPersonalityPreset(payload)) {
      editorError.value =
        "请填写性格名称、简介和正文，并检查分类及温度（0–2）。";
      return;
    }
  } else if (theme.value) {
    payload = { ...theme.value, name: theme.value.name.trim() };
    if (!isCustomTheme(payload)) {
      editorError.value = "请填写 1–40 字的主题名称，并检查颜色和主题背景。";
      return;
    }
  } else return;
  const current = new AbortController();
  mutation = current;
  busy.value = true;
  editorError.value = "";
  try {
    await catalogApi.save(kind.value, payload, editing.value, current.signal);
    if (!alive || current.signal.aborted) return;
    busy.value = false;
    close();
    notice.value = "草稿已保存，确认发布后用户才能读取新版内容。";
    await load();
  } catch (cause) {
    if (alive && !current.signal.aborted) failed(cause);
  } finally {
    if (current === mutation) busy.value = false;
  }
}
async function confirmAction() {
  const value = confirmation.value;
  if (!value || busy.value || conflict.value) return;
  const current = new AbortController();
  mutation = current;
  busy.value = true;
  editorError.value = "";
  try {
    await catalogApi.action(value.item, value.action, current.signal);
    if (!alive || current.signal.aborted) return;
    confirmation.value = undefined;
    notice.value = `「${value.item.name}」已${actionLabels[value.action]}。`;
    await load();
  } catch (cause) {
    if (alive && !current.signal.aborted) failed(cause);
  } finally {
    if (current === mutation) busy.value = false;
  }
}
function ask(item: CatalogItem, action: "publish" | "withdraw" | "delete") {
  editorError.value = "";
  conflict.value = false;
  confirmation.value = { item, action };
}
function reloadConflict() {
  if (busy.value) return;
  close();
  confirmation.value = undefined;
  void load();
}
function changeMode() {
  if (theme.value)
    theme.value.colors = createCustomTheme(theme.value.mode).colors;
}
async function importTheme(event: Event) {
  const input = event.target as HTMLInputElement,
    file = input.files?.[0];
  input.value = "";
  if (!file || !theme.value || busy.value) return;
  const ticket = generation;
  busy.value = true;
  editorError.value = "";
  try {
    if (file.size > THEME_FILE_MAX_BYTES)
      throw new Error("主题文件不能超过 2 MiB。");
    const value = parseThemeFile(await file.text());
    if (alive && ticket === generation && theme.value)
      theme.value = { ...value, id: theme.value.id };
  } catch (cause) {
    if (alive && ticket === generation) editorError.value = message(cause);
  } finally {
    if (alive && ticket === generation) busy.value = false;
  }
}
async function uploadBackground(event: Event) {
  const input = event.target as HTMLInputElement,
    file = input.files?.[0];
  input.value = "";
  if (!file || !theme.value || busy.value) return;
  const ticket = generation;
  busy.value = true;
  editorError.value = "";
  try {
    const value = await prepareBackground(file, { maxLength: 190_000 });
    if (alive && ticket === generation && theme.value)
      theme.value.background = value;
  } catch (cause) {
    if (alive && ticket === generation) editorError.value = message(cause);
  } finally {
    if (alive && ticket === generation) busy.value = false;
  }
}
onMounted(load);
onBeforeUnmount(() => {
  alive = false;
  generation++;
  request?.abort();
  mutation?.abort();
});
</script>

<template>
  <section class="admin-page catalog-page">
    <header class="admin-page-heading">
      <div>
        <p class="admin-eyebrow">内容管理</p>
        <h1>性格与主题</h1>
        <p class="catalog-description">
          管理用户可选择的公共内容，编辑保存后再确认发布。
        </p>
      </div>
      <button
        class="admin-button admin-button-primary"
        type="button"
        :disabled="busy || loading"
        @click="open()"
      >
        <Plus :size="17" />新增{{ noun }}
      </button>
    </header>
    <ContentCreationGuide admin />
    <div class="catalog-tabs" role="group" aria-label="内容分类">
      <button
        type="button"
        :aria-pressed="kind === 'personalities'"
        @click="switchKind('personalities')"
      >
        <Sparkles :size="18" />基础性格
      </button>
      <button
        type="button"
        :aria-pressed="kind === 'themes'"
        @click="switchKind('themes')"
      >
        <Palette :size="18" />公共主题
      </button>
    </div>
    <section class="admin-card catalog-content" :aria-busy="loading">
      <div class="catalog-summary">
        <strong>{{ noun }}目录</strong
        ><span
          >共 {{ items.length }} 项 · 用户可见 {{ publishedCount }} 项</span
        >
      </div>
      <form class="catalog-filters" @submit.prevent>
        <label class="catalog-search"
          ><Search :size="17" /><input
            v-model="query"
            type="search"
            :aria-label="`搜索${noun}`"
            :placeholder="`搜索${noun}名称`"
            maxlength="60"
        /></label>
        <select v-model="status" :aria-label="`${noun}发布状态`">
          <option value="">全部状态</option>
          <option value="draft">草稿</option>
          <option value="published">已发布</option>
          <option value="withdrawn">已下架</option>
        </select>
        <button
          class="admin-button"
          type="button"
          :disabled="loading || busy"
          @click="load"
        >
          <RefreshCw :size="16" />刷新
        </button>
      </form>
      <p v-if="notice" class="admin-notice" role="status">{{ notice }}</p>
      <p v-if="error" class="admin-alert" role="alert">
        {{ error }}
        <button class="admin-button" type="button" @click="load">重试</button>
      </p>
      <p v-if="loading" class="catalog-empty" role="status">
        正在读取{{ noun }}…
      </p>
      <p v-else-if="!error && !visible.length" class="catalog-empty">
        {{
          items.length
            ? "没有符合筛选的内容，请调整条件。"
            : `还没有${noun}，点击上方「新增${noun}」开始。`
        }}
      </p>
      <div v-if="!loading" class="catalog-grid">
        <article v-for="item in visible" :key="item.id" class="catalog-item">
          <div class="catalog-item-heading">
            <span
              v-if="'avatar' in item.payload"
              class="catalog-avatar"
              aria-hidden="true"
              >{{ item.payload.avatar }}</span
            >
            <span
              v-else
              class="catalog-avatar catalog-swatch"
              :style="{
                background: item.payload.colors.background,
                color: item.payload.colors.accent,
              }"
              aria-hidden="true"
              >Aa</span
            >
            <div>
              <h2>{{ item.name }}</h2>
              <small
                >{{ item.builtin ? "内置内容" : "管理员创建"
                }}<template v-if="'audience' in item.payload">
                  · {{ item.payload.audience === "male" ? "男频" : "女频" }} ·
                  {{ item.payload.genre }}</template
                ><template v-else>
                  ·
                  {{ item.payload.mode === "dark" ? "深色" : "浅色" }}</template
                ></small
              >
            </div>
            <span
              class="admin-badge"
              :class="{ 'is-success': item.status === 'published' }"
              >{{ labels[item.status] }}</span
            >
          </div>
          <p v-if="'tagline' in item.payload" class="catalog-tagline">
            {{ item.payload.tagline }}
          </p>
          <p
            v-if="item.status === 'draft' && item.available"
            class="catalog-draft-note"
          >
            新版待发布，用户仍可选择之前的版本。
          </p>
          <div class="catalog-item-actions">
            <button
              class="admin-button"
              type="button"
              :disabled="busy"
              :aria-label="`编辑${noun} ${item.name}`"
              @click="open(item)"
            >
              编辑{{ noun }}
            </button>
            <button
              v-if="item.status !== 'published'"
              class="admin-button admin-button-primary"
              type="button"
              :disabled="busy"
              @click="ask(item, 'publish')"
            >
              发布
            </button>
            <button
              v-if="item.available"
              class="admin-button"
              type="button"
              :disabled="busy"
              @click="ask(item, 'withdraw')"
            >
              下架
            </button>
            <button
              v-if="!item.builtin && !item.available"
              class="admin-button admin-button-danger"
              type="button"
              :disabled="busy"
              @click="ask(item, 'delete')"
            >
              删除
            </button>
          </div>
        </article>
      </div>
      <button
        v-if="!loading && kind === 'themes' && filtered.length > 4"
        type="button"
        class="admin-button"
        :aria-expanded="themesExpanded"
        @click="themesExpanded = !themesExpanded"
      >
        {{ themesExpanded ? "收起主题" : `展开全部 ${filtered.length} 个主题` }}
      </button>
    </section>
    <AdminDialog
      v-if="editorOpened"
      class="catalog-dialog"
      :title="`${editing ? '编辑' : '新增'}${noun}`"
      :busy="busy"
      @close="close"
    >
      <form id="catalog-editor" class="catalog-editor" @submit.prevent="save">
        <p class="catalog-help">
          {{
            editing?.available
              ? "保存不会覆盖用户当前看到的版本，确认发布后才会更新公共目录。"
              : "先保存草稿，再在目录确认发布。用户已保存的伙伴与主题不受编辑或下架影响。"
          }}
        </p>
        <fieldset :disabled="busy || conflict">
          <template v-if="personality">
            <div class="admin-form-field">
              <label for="catalog-personality-name">性格名称</label
              ><input
                id="catalog-personality-name"
                v-model="personality.name"
                maxlength="60"
                required
              />
            </div>
            <div class="catalog-field-pair">
              <div class="admin-form-field">
                <label for="catalog-audience">阅读偏好</label
                ><select id="catalog-audience" v-model="personality.audience">
                  <option
                    v-for="item in PERSONALITY_AUDIENCES"
                    :key="item.id"
                    :value="item.id"
                  >
                    {{ item.name }}
                  </option>
                </select>
              </div>
              <div class="admin-form-field">
                <label for="catalog-category">题材分类</label
                ><select id="catalog-category" v-model="personality.category">
                  <option
                    v-for="item in PERSONALITY_CATEGORIES"
                    :key="item.id"
                    :value="item.id"
                  >
                    {{ item.name }}
                  </option>
                </select>
              </div>
            </div>
            <div class="catalog-field-pair">
              <div class="admin-form-field">
                <label for="catalog-genre">题材标签</label
                ><input
                  id="catalog-genre"
                  v-model="personality.genre"
                  maxlength="40"
                  required
                />
              </div>
              <div class="admin-form-field">
                <label for="catalog-avatar">性格图标</label
                ><input
                  id="catalog-avatar"
                  v-model="personality.avatar"
                  maxlength="24"
                  required
                />
              </div>
            </div>
            <div class="admin-form-field">
              <label for="catalog-tagline">一句话简介</label
              ><input
                id="catalog-tagline"
                v-model="personality.tagline"
                maxlength="160"
                required
              />
            </div>
            <div class="admin-form-field">
              <label for="catalog-description">伙伴简介（可选）</label
              ><textarea
                id="catalog-description"
                v-model="personality.description"
                maxlength="500"
                rows="2"
                placeholder="留空时使用性格名称和一句话简介"
              />
            </div>
            <div class="admin-form-field">
              <label for="catalog-prompt"
                >性格正文
                <small
                  >{{ personality.systemPrompt.length }} / 100000</small
                ></label
              ><textarea
                id="catalog-prompt"
                v-model="personality.systemPrompt"
                class="catalog-prompt"
                maxlength="100000"
                rows="12"
                required
                placeholder="填写角色身份、性格、说话方式与互动设定"
              />
            </div>
            <div class="admin-form-field">
              <label for="catalog-temperature">回复温度（0–2）</label
              ><input
                id="catalog-temperature"
                v-model.number="personality.temperature"
                type="number"
                min="0"
                max="2"
                step="0.05"
                required
              />
            </div>
          </template>
          <template v-if="theme">
            <label class="admin-button catalog-import"
              ><Upload :size="16" />导入已有主题 JSON<input
                type="file"
                accept=".json,application/json"
                class="admin-sr-only"
                aria-label="导入公共主题文件"
                @change="importTheme"
            /></label>
            <div class="admin-form-field">
              <label for="catalog-theme-name">主题名称</label
              ><input
                id="catalog-theme-name"
                v-model="theme.name"
                maxlength="40"
                required
              />
            </div>
            <div class="admin-form-field">
              <label for="catalog-author">作者（可选）</label
              ><input
                id="catalog-author"
                v-model="theme.author"
                maxlength="60"
              />
            </div>
            <div class="catalog-field-pair">
              <div class="admin-form-field">
                <label for="catalog-mode">明暗模式</label
                ><select
                  id="catalog-mode"
                  v-model="theme.mode"
                  @change="changeMode"
                >
                  <option value="light">浅色</option>
                  <option value="dark">深色</option>
                </select>
              </div>
              <div class="admin-form-field">
                <label for="catalog-effect">背景动效</label
                ><select id="catalog-effect" v-model="theme.effect">
                  <option value="none">无动效</option>
                  <option value="stars">星空</option>
                  <option value="petals">花瓣</option>
                  <option value="moonlight">月光</option>
                </select>
              </div>
            </div>
            <div class="catalog-colors">
              <label v-for="field in colorFields" :key="field.key"
                >{{ field.label
                }}<input
                  type="color"
                  :aria-label="`${field.label}颜色`"
                  :value="theme.colors[field.key] || '#ffffff'"
                  @input="
                    theme.colors[field.key] = (
                      $event.target as HTMLInputElement
                    ).value
                  "
                /><small>{{ theme.colors[field.key] || "自动" }}</small></label
              >
            </div>
            <div class="admin-form-field">
              <label for="catalog-radius">圆角（0–28）</label
              ><input
                id="catalog-radius"
                v-model.number="theme.radius"
                type="number"
                min="0"
                max="28"
                required
              />
            </div>
            <div class="admin-form-field">
              <label for="catalog-background">主题背景（可选）</label
              ><input
                id="catalog-background"
                type="file"
                :accept="BACKGROUND_ACCEPT"
                @change="uploadBackground"
              /><small
                >支持静态图、GIF、动态 WebP、APNG、MP4 与
                WebM。静态图自动压缩；动画请先压缩至 139 KiB 内。</small
              ><button
                v-if="theme.background"
                class="admin-button"
                type="button"
                @click="delete theme.background"
              >
                移除背景
              </button>
            </div>
            <div
              class="catalog-theme-preview"
              :style="themeVariables"
              aria-label="主题预览"
            >
              <BackgroundMedia
                v-if="theme.background && isVideoBackground(theme.background)"
                :src="theme.background"
                class="catalog-preview-video"
              />
              <strong>{{ theme.name || "新主题" }}</strong>
              <p>这是伙伴发来的消息</p>
              <p class="catalog-self">你好，今天过得怎么样？</p>
              <span>按钮与主色</span>
            </div>
          </template>
        </fieldset>
        <p v-if="editorError" class="admin-alert" role="alert">
          {{ editorError }}
        </p>
        <button
          v-if="conflict"
          class="admin-button"
          type="button"
          @click="reloadConflict"
        >
          关闭并刷新内容
        </button>
      </form>
      <template #footer
        ><button
          class="admin-button"
          type="button"
          :disabled="busy"
          @click="close"
        >
          取消</button
        ><button
          class="admin-button admin-button-primary"
          type="submit"
          form="catalog-editor"
          :disabled="busy || conflict"
        >
          {{ busy ? "处理中…" : "保存草稿" }}
        </button></template
      >
    </AdminDialog>
    <AdminDialog
      v-if="confirmation"
      :title="`确认${actionLabels[confirmation.action]}${noun}`"
      :busy="busy"
      @close="confirmation = undefined"
    >
      <p>
        即将{{ actionLabels[confirmation.action] }}「{{
          confirmation.item.name
        }}」。{{
          confirmation.action === "publish"
            ? "发布后用户可在客户端读取并选择，请确认内容无误。"
            : "用户已保存的伙伴性格和主题副本会继续保留。"
        }}
      </p>
      <p v-if="editorError" class="admin-alert" role="alert">
        {{ editorError }}
      </p>
      <button
        v-if="conflict"
        type="button"
        class="admin-button"
        @click="reloadConflict"
      >
        关闭并刷新内容
      </button>
      <template #footer
        ><button
          class="admin-button"
          type="button"
          :disabled="busy"
          @click="confirmation = undefined"
        >
          取消</button
        ><button
          class="admin-button"
          :class="
            confirmation.action === 'delete'
              ? 'admin-button-danger'
              : 'admin-button-primary'
          "
          type="button"
          :disabled="busy || conflict"
          @click="confirmAction"
        >
          {{ busy ? "处理中…" : `确认${actionLabels[confirmation.action]}` }}
        </button></template
      >
    </AdminDialog>
  </section>
</template>

<style scoped>
.catalog-dialog[open] {
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.catalog-dialog :deep(.admin-dialog-body) {
  overflow-y: auto;
  min-height: 0;
}
.catalog-dialog :deep(.admin-dialog-heading),
.catalog-dialog :deep(.admin-dialog-footer) {
  flex-shrink: 0;
}
.catalog-description,
.catalog-help {
  color: var(--admin-muted);
  font-size: 13px;
  margin-top: 8px;
}
.catalog-tabs {
  display: flex;
  gap: 8px;
  margin-bottom: 20px;
  padding: 5px;
  background: #e7e5eb;
  border-radius: 15px;
  width: fit-content;
}
.catalog-tabs button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border: 0;
  background: none;
  padding: 11px 24px;
  border-radius: 11px;
  min-height: 44px;
}
.catalog-tabs button[aria-pressed="true"] {
  background: #fff;
  color: var(--admin-blue);
  box-shadow: 0 2px 8px #272b3308;
}
.catalog-content {
  padding: 24px;
}
.catalog-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  margin-bottom: 18px;
}
.catalog-summary strong {
  font-size: 17px;
}
.catalog-summary span {
  color: var(--admin-muted);
  font-size: 12px;
}
.catalog-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 20px;
}
.catalog-search {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 200px;
  padding: 0 12px;
  background: var(--admin-panel);
  border: 1px solid var(--admin-line);
  border-radius: 12px;
  min-width: 0;
}
.catalog-search input {
  min-width: 0;
  width: 100%;
  min-height: 44px;
  border: 0;
  outline-offset: 0;
  background: transparent;
}
.catalog-filters select {
  border: 1px solid var(--admin-line);
  background: var(--admin-panel);
  border-radius: 12px;
  padding: 10px 12px;
}
.catalog-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.catalog-item {
  border: 1px solid var(--admin-line);
  border-radius: 16px;
  padding: 18px;
  min-width: 0;
  background: var(--admin-panel);
}
.catalog-item-heading {
  display: flex;
  align-items: center;
  gap: 10px;
}
.catalog-item-heading > div {
  flex: 1;
  min-width: 0;
}
.catalog-item-heading h2 {
  font-size: 16px;
  overflow-wrap: anywhere;
}
.catalog-item-heading small {
  display: block;
  color: var(--admin-muted);
  margin-top: 3px;
  font-size: 11px;
}
.catalog-item-heading .admin-badge {
  flex-shrink: 0;
}
.catalog-avatar {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 44px;
  height: 44px;
  font-size: 24px;
  border-radius: 13px;
  background: var(--admin-soft);
}
.catalog-swatch {
  font-size: 19px;
  border: 1px solid var(--admin-line);
}
.catalog-tagline {
  margin-top: 14px !important;
  color: var(--admin-muted);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.catalog-draft-note {
  margin-top: 10px !important;
  color: #9b6814;
  font-size: 12px;
}
.catalog-item-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 18px;
}
.catalog-empty {
  text-align: center;
  padding: 40px 16px;
  color: var(--admin-muted);
}
.catalog-editor {
  display: grid;
  gap: 18px;
}
.catalog-editor fieldset {
  display: grid;
  gap: 16px;
  border: 0;
  padding: 0;
  margin: 0;
  min-width: 0;
}
.catalog-editor textarea {
  width: 100%;
  max-width: 100%;
  resize: vertical;
  padding: 12px;
  border: 1px solid var(--admin-line);
  border-radius: 12px;
  background: #fff;
  color: var(--admin-ink);
  font: inherit;
  line-height: 1.7;
}
.catalog-prompt {
  min-height: 230px;
}
.catalog-field-pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.catalog-editor small {
  color: var(--admin-muted);
  font-size: 11px;
}
.catalog-colors {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.catalog-colors label {
  display: grid;
  grid-template-columns: 1fr 40px;
  align-items: center;
  padding: 10px;
  border: 1px solid var(--admin-line);
  border-radius: 12px;
  min-width: 0;
  font-size: 13px;
}
.catalog-colors input {
  width: 40px;
  height: 36px;
  border: 0;
  background: transparent;
  padding: 0;
}
.catalog-colors small {
  grid-column: 1 / -1;
}
.catalog-import {
  width: fit-content;
  cursor: pointer;
}
.catalog-theme-preview {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  display: grid;
  gap: 12px;
  padding: 22px;
  border-radius: var(--radius-card, 18px);
  background: var(--bg);
  color: var(--ink);
  background-image: var(--custom-theme-background);
  background-size: cover;
}
.catalog-preview-video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  z-index: -1;
}
.catalog-theme-preview p {
  border-radius: var(--radius-message);
  background: var(--chat-message);
  padding: 10px 13px;
  width: fit-content;
  max-width: 90%;
}
.catalog-theme-preview .catalog-self {
  background: var(--chat-self);
  justify-self: end;
}
.catalog-theme-preview > span {
  padding: 8px 15px;
  border-radius: var(--radius-control);
  background: var(--accent);
  color: var(--on-accent);
  justify-self: start;
}
@media (max-width: 1000px) {
  .catalog-grid {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 760px) {
  .catalog-tabs {
    width: 100%;
  }
  .catalog-tabs button {
    flex: 1;
    padding: 10px 12px;
  }
  .catalog-content {
    padding: 16px;
  }
  .catalog-item {
    padding: 15px;
  }
  .catalog-item-actions .admin-button {
    flex: 1;
    min-height: 44px;
  }
  .catalog-filters select {
    flex: 1;
    min-width: 0;
  }
  .catalog-search {
    flex-basis: 100%;
  }
  .catalog-editor :is(input, select, textarea) {
    font-size: 16px;
  }
  .catalog-description {
    max-width: 32em;
  }
}
@media (max-width: 350px) {
  .catalog-field-pair {
    grid-template-columns: 1fr;
  }
  .catalog-colors label {
    padding: 8px;
    font-size: 12px;
  }
}
</style>
