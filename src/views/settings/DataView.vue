<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch } from "vue";
import { Capacitor } from "@capacitor/core";
import { useRoute, useRouter } from "vue-router";
import {
  Download,
  Upload,
  ShieldCheck,
  Database,
  Trash2,
  HardDrive,
  Activity,
  AlertCircle,
  ArrowLeft,
  Bell,
  Check,
  ExternalLink,
  FileText,
  ChevronRight,
  Palette,
  MessageCircle,
  Camera,
  RefreshCw,
  LogOut,
  Info,
} from "lucide-vue-next";
import { ElMessageBox } from "element-plus";
import AppDialog from "../../components/AppDialog.vue";
import AdminEntryTrigger from "../../components/AdminEntryTrigger.vue";
import UserAvatar from "../../components/UserAvatar.vue";
import AvatarCropper from "../../components/AvatarCropper.vue";
import {
  isAvatarCropCancelled,
  useAvatarCropper,
} from "../../composables/useAvatarCropper";
import BackgroundExecutionSettings from "../../components/BackgroundExecutionSettings.vue";
import FeedbackCard from "../../components/FeedbackCard.vue";
import CustomThemeEditor from "../../components/CustomThemeEditor.vue";
import ThemeCover from "../../components/ThemeCover.vue";
import { prepareAvatar } from "../../core/media/avatar";
import { exportTextFile } from "../../core/platform/files";
import { navigateBack } from "../../core/platform/navigation";
import { useWorkspaceStore } from "../../stores/workspace";
import { repository } from "../../data/repositories";
import { db } from "../../data/db";
import { chatRuntime } from "../../core/network/chat";
import {
  APP_VERSION,
  APP_BUILD_TIME,
  APP_COMMIT,
} from "../../core/app/version";
import { checkForUpdate } from "../../core/app/update";
import { requestedUpdate } from "../../core/app/update-prompt";
import { authState } from "../../core/auth/session";
import { clearMomentFeedCache } from "../../core/moments/feed-cache";
import { BUILTIN_THEME_OPTIONS, getThemeLabel } from "../../core/themes";
import {
  DEFAULT_BUBBLE_STYLE,
  type AppLayoutSize,
  type BubbleStyle,
} from "../../data/models";
import type { ReplySpeed } from "../../core/network/reply-pacing";
const store = useWorkspaceStore(),
  router = useRouter(),
  route = useRoute();
type SettingsSection =
  "appearance" | "chat" | "background" | "backup" | "diagnostics" | "privacy";
const sectionTitles: Record<SettingsSection, string> = {
  appearance: "外观",
  chat: "聊天",
  background: "后台与通知",
  backup: "数据与备份",
  diagnostics: "使用与诊断",
  privacy: "隐私与安全",
};
const section = computed<SettingsSection | "">(() => {
  const value = String(route.query.section || "");
  return Object.prototype.hasOwnProperty.call(sectionTitles, value)
    ? (value as SettingsSection)
    : "";
});
const sectionTitle = computed(() =>
  section.value ? sectionTitles[section.value] : "",
);
function openSection(value: SettingsSection) {
  void router.push({ path: "/settings/data", query: { section: value } });
}
function closeSection() {
  void navigateBack(router);
}
const androidApp =
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
const busy = ref(false),
  avatarInput = ref<HTMLInputElement>(),
  avatarBusy = ref(false),
  importInput = ref<HTMLInputElement>(),
  persistent = ref(false),
  estimate = ref<StorageEstimate>(),
  messageCount = ref(0),
  statsLoading = ref(false);
const hasActive = computed(() => Object.keys(chatRuntime.active).length > 0);
// The app shell owns the full logout cleanup (services, scheduler, credentials).
const requestLogout = () =>
  window.dispatchEvent(new Event("stellatalk:logout"));
const requestOnboarding = () =>
  window.dispatchEvent(new Event("stellatalk:onboarding"));
const updateBusy = ref(false);
const updateStatus = ref("");
const updateUrl = ref("");
const updateNotesUrl = ref("");
async function syncAccountData() {
  try {
    await store.syncPrivateData();
    store.notify("账号数据已同步。", "success");
  } catch {
    // The persistent error and retry controls remain visible in this panel.
  }
}
async function resolveCloudConflict(preference: "local" | "cloud") {
  const accountId = authState.user?.id;
  const token = authState.accessToken;
  try {
    await ElMessageBox.confirm(
      preference === "cloud"
        ? "将用云端版本替换发生冲突的本机伙伴和连接；本机的冲突修改将被覆盖。"
        : "将用本机版本替换发生冲突的云端伙伴和连接；其他设备的冲突修改将被覆盖。",
      "处理同步冲突",
      {
        confirmButtonText: "确认使用",
        cancelButtonText: "取消",
        type: "warning",
      },
    );
    if (authState.user?.id !== accountId || authState.accessToken !== token)
      return;
    await store.resolveCloudConflict(preference);
    store.notify("同步冲突已处理。", "success");
  } catch {
    // Cancellation keeps both versions; failures stay in the sync panel.
  }
}
const buildLabel = APP_COMMIT ? `${APP_VERSION} (${APP_COMMIT})` : APP_VERSION;
const buildTimeLabel = APP_BUILD_TIME
  ? new Date(APP_BUILD_TIME).toLocaleString()
  : "";

async function checkUpdate() {
  if (updateBusy.value) return;
  updateBusy.value = true;
  updateStatus.value = "";
  updateUrl.value = "";
  updateNotesUrl.value = "";
  try {
    const result = await checkForUpdate();
    if (result.updateAvailable) {
      updateStatus.value = `发现新版本 ${result.latestVersion}（当前 ${result.currentVersion}）`;
      updateUrl.value = result.downloadUrl;
      updateNotesUrl.value = result.releaseNotesUrl;
      // On Android, reuse the global download card instead of only a link.
      if (androidApp && result.downloadUrl) requestedUpdate.value = result;
    } else {
      updateStatus.value = `已是最新版本（${result.currentVersion}）`;
    }
  } catch (error) {
    updateStatus.value =
      error instanceof Error ? error.message : "检查更新失败，请稍后重试。";
  } finally {
    updateBusy.value = false;
  }
}

function openRelease(url: string) {
  if (!url) return;
  window.open(
    url,
    Capacitor.isNativePlatform() ? "_system" : "_blank",
    "noopener,noreferrer",
  );
}
const userName = ref(store.settings.userName);
const userSignature = ref(store.settings.userSignature);
const userAvatar = ref(store.settings.userAvatar);
const {
  avatarCropImage,
  selectAvatarCrop,
  cancelAvatarCrop,
  confirmAvatarCrop,
} = useAvatarCropper();
let avatarUploadVersion = 0;
watch(
  () => [route.fullPath, authState.user?.id, authState.accessToken],
  () => {
    avatarUploadVersion++;
    cancelAvatarCrop();
    avatarBusy.value = false;
  },
);
onBeforeUnmount(() => avatarUploadVersion++);
const profileEditing = ref(false);
const profileBusy = ref(false);
const profileSaving = computed(() => profileBusy.value || avatarBusy.value);
const settingsAvatarSize = computed(
  () =>
    ({ compact: 44, standard: 48, comfortable: 52 })[store.settings.layoutSize],
);
watch(
  () => store.settings.userName,
  (value) => {
    if (!profileEditing.value) userName.value = value;
  },
);
watch(
  () => store.settings.userSignature,
  (value) => {
    if (!profileEditing.value) userSignature.value = value;
  },
);
function editProfile() {
  userName.value = store.settings.userName;
  userSignature.value = store.settings.userSignature;
  userAvatar.value = store.settings.userAvatar;
  profileEditing.value = true;
}
function closeProfileEditor() {
  if (!profileSaving.value) profileEditing.value = false;
}
async function finishProfileEditing() {
  if (profileSaving.value) return;
  const name = userName.value.trim();
  const signature = userSignature.value.trim();
  if (!name || name.length > 40) {
    store.notify("昵称需为 1–40 个字符。", "error");
    return;
  }
  if (signature.length > 500) {
    store.notify("个性签名不能超过 500 个字符。", "error");
    return;
  }
  profileBusy.value = true;
  try {
    await store.setSettings({
      userName: name,
      userSignature: signature,
      userAvatar: userAvatar.value,
    });
    profileEditing.value = false;
  } catch (error) {
    store.notify(
      error instanceof Error ? error.message : "个人资料保存失败",
      "error",
    );
  } finally {
    profileBusy.value = false;
  }
}
const failedRuns = computed(() =>
  store.runs.filter((r) => r.status === "failed"),
);
const themeOptions = BUILTIN_THEME_OPTIONS;
const bubbleOptions = [
  { value: "classic", label: "经典气泡" },
  { value: "combined", label: "长文合并" },
] as const;
const bubbleStyle = computed(
  () => store.settings.bubbleStyle ?? DEFAULT_BUBBLE_STYLE,
);
const bubbleBusy = ref(false);
async function selectBubbleStyle(value: BubbleStyle, event: Event) {
  if (bubbleBusy.value || value === bubbleStyle.value) return;
  const fieldset = (event.target as HTMLInputElement).closest("fieldset");
  bubbleBusy.value = true;
  try {
    await store.setSettings({ bubbleStyle: value });
  } catch (error) {
    for (const input of fieldset?.querySelectorAll<HTMLInputElement>("input") ??
      [])
      input.checked = input.value === bubbleStyle.value;
    store.notify(
      error instanceof Error ? error.message : "气泡样式保存失败",
      "error",
    );
  } finally {
    bubbleBusy.value = false;
  }
}
const layoutOptions: { value: AppLayoutSize; label: string }[] = [
  { value: "compact", label: "紧凑" },
  { value: "standard", label: "标准" },
  { value: "comfortable", label: "宽松" },
];
const appearanceSummary = computed(
  () =>
    `${getThemeLabel(store.settings)} · ${layoutOptions.find((layout) => layout.value === store.settings.layoutSize)?.label}`,
);
const layoutBusy = ref(false);
async function selectLayoutSize(layoutSize: AppLayoutSize, event: Event) {
  if (layoutBusy.value || layoutSize === store.settings.layoutSize) return;
  const fieldset = (event.target as HTMLInputElement).closest("fieldset");
  layoutBusy.value = true;
  try {
    await store.setSettings({ layoutSize });
  } catch (error) {
    fieldset
      ?.querySelectorAll<HTMLInputElement>('input[name="layout-size"]')
      .forEach((input) => {
        input.checked = input.value === store.settings.layoutSize;
      });
    store.notify(
      error instanceof Error ? error.message : "布局保存失败",
      "error",
    );
  } finally {
    layoutBusy.value = false;
  }
}
let statsGeneration = 0;
async function loadStats() {
  const generation = ++statsGeneration;
  const accountId = authState.user?.id;
  statsLoading.value = true;
  try {
    const [storage, retained, count] = await Promise.all([
      navigator.storage?.estimate?.().catch(() => undefined),
      navigator.storage?.persisted?.().catch(() => false),
      db.messages.count(),
    ]);
    if (generation !== statsGeneration || accountId !== authState.user?.id)
      return;
    estimate.value = storage;
    persistent.value = retained || false;
    messageCount.value = count;
  } catch {
    if (generation === statsGeneration)
      store.notify("暂时无法读取本机数据统计。");
  } finally {
    if (generation === statsGeneration) statsLoading.value = false;
  }
}
const swipePreview = inject("stellatalk:swipe-preview", false);
watch(
  [section, () => authState.user?.id],
  ([value]) => {
    ++statsGeneration;
    messageCount.value = 0;
    estimate.value = undefined;
    persistent.value = false;
    if (value === "backup" && !swipePreview) void loadStats();
  },
  { immediate: true },
);
onBeforeUnmount(() => ++statsGeneration);
async function exportData() {
  busy.value = true;
  try {
    const data = await repository.exportData();
    const result = await exportTextFile({
      content: data,
      filename: `樱绊-本地备份-${new Date().toISOString().slice(0, 10)}.json`,
      mimeType: "application/json",
    });
    if (result === "downloaded")
      store.notify("备份已导出，不包含 API Key 和加密凭据。", "success");
    else if (result === "shared")
      store.notify(
        "备份已交给系统分享，不包含 API Key 和加密凭据。",
        "success",
      );
  } catch (e) {
    store.notify((e as Error).message, "error");
  } finally {
    busy.value = false;
  }
}
async function importData(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  if (hasActive.value) {
    store.notify("请先停止正在生成的对话，再导入数据。", "error");
    return;
  }
  busy.value = true;
  try {
    if (file.size > 20 * 1024 * 1024)
      throw new Error("文件超过 20 MB，请选择较小的备份。");
    const text = await file.text();
    await ElMessageBox.confirm(
      "导入会替换当前账号的全部本地业务数据，并清除当前账号的 Key 和本地加密凭据。请先导出备份；文件校验失败时原数据会保留。",
      "替换本地数据？",
      {
        confirmButtonText: "导入并替换",
        cancelButtonText: "取消",
        type: "warning",
      },
    );
    await repository.importData(text);
    clearMomentFeedCache();
    await store.refresh();
    await loadStats();
    store.notify("备份已恢复，请重新输入各连接的凭据。", "success");
  } catch (e) {
    if (e instanceof Error) store.notify(e.message, "error");
  } finally {
    busy.value = false;
  }
}
async function clearAll() {
  if (hasActive.value) {
    store.notify("请先停止所有正在生成的对话。", "error");
    return;
  }
  try {
    await ElMessageBox.confirm(
      "会永久删除本浏览器内的连接、角色、会话、任务和加密凭据。此操作无法撤销，建议先导出备份。",
      "删除当前账号的本地数据？",
      {
        confirmButtonText: "删除全部数据",
        cancelButtonText: "保留数据",
        type: "warning",
      },
    );
    busy.value = true;
    await repository.clearAll();
    clearMomentFeedCache();
    await store.refresh();
    await loadStats();
    store.notify("当前账号的本地数据已删除。", "success");
    await router.push("/chats");
  } catch (e) {
    if (e instanceof Error) store.notify(e.message, "error");
  } finally {
    busy.value = false;
  }
}
async function persistStorage() {
  try {
    persistent.value = (await navigator.storage?.persist()) || false;
    store.notify(
      persistent.value
        ? "浏览器已允许持久存储。"
        : "浏览器暂未授予持久存储，请定期导出备份。",
      persistent.value ? "success" : "info",
    );
  } catch {
    store.notify("当前浏览器不支持申请持久存储。");
  }
}
async function preferences(value: Parameters<typeof store.setSettings>[0]) {
  try {
    await store.setSettings(value);
  } catch (e) {
    store.notify((e as Error).message, "error");
  }
}
async function uploadAvatar(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || avatarBusy.value) return;
  const version = ++avatarUploadVersion;
  avatarBusy.value = true;
  try {
    const avatar = await prepareAvatar(file, (image) =>
      selectAvatarCrop(
        image,
        () => version === avatarUploadVersion && profileEditing.value,
      ),
    );
    if (version === avatarUploadVersion) userAvatar.value = avatar;
  } catch (error) {
    if (isAvatarCropCancelled(error) || version !== avatarUploadVersion) return;
    store.notify(
      error instanceof Error ? error.message : "头像保存失败",
      "error",
    );
  } finally {
    if (version === avatarUploadVersion) avatarBusy.value = false;
  }
}
</script>
<template>
  <div
    class="page data-page settings-home"
    :class="{ 'settings-index': !section }"
  >
    <template v-if="!section">
      <header class="settings-page-heading">
        <h1>设置</h1>
        <p>外观、伙伴与工作方式</p>
      </header>

      <button
        class="settings-profile"
        aria-label="编辑个人资料"
        @click="editProfile"
      >
        <UserAvatar
          :avatar="store.settings.userAvatar"
          :name="store.settings.userName"
          :size="settingsAvatarSize"
        />
        <span class="settings-profile-copy">
          <span class="profile-eyebrow">个人资料</span>
          <strong>{{ store.settings.userName }}</strong>
          <span>{{ store.settings.userSignature || "编辑个人资料" }}</span>
        </span>
        <span class="profile-overview" aria-label="工作区概览">
          <span
            ><strong>{{ store.personas.length }}</strong> 位伙伴</span
          >
          <span>
            <strong>{{
              store.connections.filter((connection) => connection.enabled)
                .length
            }}</strong>
            个已启用连接
          </span>
          <span class="profile-sync-state">{{
            store.cloudSyncing
              ? "正在同步"
              : store.cloudSyncError
                ? "同步需处理"
                : authState.status === "authenticated"
                  ? "账号已登录"
                  : "本机工作区"
          }}</span>
        </span>
      </button>

      <div class="settings-grid">
        <details class="settings-panel settings-disclosure appearance-panel">
          <summary @click.prevent="openSection('appearance')">
            <span class="disclosure-icon"><Palette :size="19" /></span>
            <span class="settings-summary-copy">
              <strong>外观</strong>
              <small>{{ appearanceSummary }}</small>
            </span>
            <ChevronRight :size="17" aria-hidden="true" />
          </summary>
        </details>
        <details class="settings-panel settings-disclosure chat-panel">
          <summary @click.prevent="openSection('chat')">
            <span class="disclosure-icon"><MessageCircle :size="19" /></span>
            <span class="settings-summary-copy">
              <strong>聊天</strong>
              <small
                >{{
                  store.settings.historyEnabled ? "历史已开启" : "历史已关闭"
                }}
                ·
                {{
                  store.settings.enterToSend ? "Enter 发送" : "Enter 换行"
                }}</small
              >
            </span>
            <ChevronRight :size="17" aria-hidden="true" />
          </summary>
        </details>
        <div class="settings-secondary">
          <h2 class="settings-group-title">数据与账号</h2>
          <details class="settings-panel settings-disclosure data-disclosure">
            <summary @click.prevent="openSection('backup')">
              <span class="disclosure-icon"><Database :size="19" /></span>
              <span>数据与备份</span>
              <small v-if="store.cloudSyncError" class="row-note"
                >同步异常</small
              >
              <ChevronRight :size="17" aria-hidden="true" />
            </summary>
          </details>
          <details class="settings-panel settings-disclosure usage-disclosure">
            <summary @click.prevent="openSection('diagnostics')">
              <span class="disclosure-icon"><Activity :size="19" /></span>
              <span>使用与诊断</span>
              <small v-if="failedRuns.length" class="row-note"
                >{{ failedRuns.length }} 项异常</small
              >
              <ChevronRight :size="17" aria-hidden="true" />
            </summary>
          </details>
          <details
            class="settings-panel settings-disclosure privacy-disclosure"
          >
            <summary @click.prevent="openSection('privacy')">
              <span class="disclosure-icon"><ShieldCheck :size="19" /></span>
              <span>隐私与安全</span>
              <ChevronRight :size="17" aria-hidden="true" />
            </summary>
          </details>
          <FeedbackCard />
          <RouterLink
            class="settings-panel settings-row about-entry"
            to="/settings/about"
          >
            <span class="settings-row-icon"><Info :size="19" /></span>
            <span class="settings-row-copy"
              ><strong>关于樱绊</strong
              ><small>版本信息、功能介绍与服务协议</small></span
            >
            <ChevronRight :size="17" aria-hidden="true" />
          </RouterLink>
          <details class="settings-panel settings-disclosure logout-panel">
            <summary @click.prevent="requestLogout">
              <span class="disclosure-icon"><LogOut :size="19" /></span>
              <span id="logout-title">退出登录</span>
              <ChevronRight :size="17" aria-hidden="true" />
            </summary>
          </details>
        </div>
      </div>
    </template>

    <template v-else>
      <header class="settings-subpage-heading">
        <button
          type="button"
          class="settings-back"
          :aria-label="section === 'background' ? '返回聊天设置' : '返回设置'"
          @click="closeSection"
        >
          <ArrowLeft :size="20" />
        </button>
        <h1>{{ sectionTitle }}</h1>
        <span class="settings-back-spacer" aria-hidden="true"></span>
      </header>

      <section
        v-if="section === 'appearance'"
        class="settings-subpage settings-appearance"
        aria-label="外观设置"
      >
        <CustomThemeEditor class="settings-themes">
          <template #builtin>
            <div class="settings-block settings-theme-block">
              <fieldset
                class="theme-picker"
                aria-label="主题"
                data-onboarding="appearance-settings"
              >
                <legend>
                  <span>推荐主题</span>
                  <label
                    class="theme-system-choice"
                    :class="{
                      selected:
                        !store.settings.activeCustomThemeId &&
                        store.settings.theme === 'system',
                    }"
                  >
                    <input
                      type="radio"
                      name="app-theme"
                      value="system"
                      aria-label="跟随系统"
                      :checked="
                        !store.settings.activeCustomThemeId &&
                        store.settings.theme === 'system'
                      "
                      @change="
                        preferences({
                          theme: 'system',
                          activeCustomThemeId: '',
                        })
                      "
                    />
                    <span>跟随系统</span>
                  </label>
                </legend>
                <div class="theme-options">
                  <label
                    v-for="theme in themeOptions.filter(
                      (option) => option.value !== 'system',
                    )"
                    :key="theme.value"
                    class="theme-choice"
                    :class="{
                      selected:
                        !store.settings.activeCustomThemeId &&
                        store.settings.theme === theme.value,
                    }"
                  >
                    <input
                      type="radio"
                      name="app-theme"
                      :value="theme.value"
                      :aria-label="theme.label"
                      :checked="
                        !store.settings.activeCustomThemeId &&
                        store.settings.theme === theme.value
                      "
                      @change="
                        preferences({
                          theme: theme.value,
                          activeCustomThemeId: '',
                        })
                      "
                    />
                    <ThemeCover class="theme-preview" :builtin="theme.value" />
                    <span class="theme-name">{{ theme.label }}</span>
                    <span class="theme-use" aria-hidden="true">{{
                      !store.settings.activeCustomThemeId &&
                      store.settings.theme === theme.value
                        ? "已使用"
                        : "设置"
                    }}</span>
                  </label>
                </div>
              </fieldset>
            </div>
          </template>
        </CustomThemeEditor>
        <div class="settings-block settings-layout-block">
          <fieldset
            class="bubble-picker"
            :disabled="bubbleBusy"
            :aria-busy="bubbleBusy"
          >
            <legend>聊天气泡</legend>
            <div class="layout-options bubble-options">
              <label
                v-for="option in bubbleOptions"
                :key="option.value"
                class="layout-choice"
                :class="{ selected: bubbleStyle === option.value }"
              >
                <input
                  type="radio"
                  name="bubble-style"
                  :value="option.value"
                  :aria-label="option.label"
                  :checked="bubbleStyle === option.value"
                  @change="selectBubbleStyle(option.value, $event)"
                />
                <span>{{ option.label }}</span>
              </label>
            </div>
          </fieldset>
        </div>
        <div class="appearance-preview" aria-label="当前外观预览">
          <div class="appearance-preview-heading">
            <span><MessageCircle :size="15" />聊天预览</span>
            <span>{{ getThemeLabel(store.settings) }}</span>
          </div>
          <div class="appearance-message self">今天过得怎么样？</div>
          <div class="appearance-message companion">
            傍晚路过河边，正好看到夕阳落下来。
            <p v-if="bubbleStyle === 'combined'">
              下次有空，我们也一起去走走吧。
            </p>
          </div>
          <div
            v-if="bubbleStyle === 'classic'"
            class="appearance-message companion"
          >
            下次有空，我们也一起去走走吧。
          </div>
        </div>
        <div class="settings-block settings-layout-block">
          <fieldset
            class="layout-picker"
            :disabled="layoutBusy"
            :aria-busy="layoutBusy"
          >
            <legend>布局大小</legend>
            <div class="layout-options">
              <label
                v-for="layout in layoutOptions"
                :key="layout.value"
                class="layout-choice"
                :class="{
                  selected: store.settings.layoutSize === layout.value,
                }"
              >
                <input
                  type="radio"
                  name="layout-size"
                  :value="layout.value"
                  :aria-label="layout.label"
                  :checked="store.settings.layoutSize === layout.value"
                  @change="selectLayoutSize(layout.value, $event)"
                />
                <span
                  class="layout-preview"
                  :class="layout.value"
                  aria-hidden="true"
                  ><span></span><span></span><span></span
                ></span>
                <span>{{ layout.label }}</span>
              </label>
            </div>
            <p class="help-text layout-help">
              调整文字、间距和控件大小，即选即生效。
            </p>
          </fieldset>
        </div>
      </section>

      <section
        v-else-if="section === 'chat'"
        class="settings-subpage"
        aria-label="聊天设置"
      >
        <div class="settings-group">
          <div class="toggle-row">
            <label for="save-history"
              ><strong>保存聊天历史</strong>
              <p>关闭后不保存新消息</p></label
            >
            <input
              id="save-history"
              type="checkbox"
              :checked="store.settings.historyEnabled"
              @change="
                preferences({
                  historyEnabled: ($event.target as HTMLInputElement).checked,
                })
              "
            />
          </div>
          <div class="toggle-row">
            <label for="enter-send"
              ><strong>按 Enter 发送</strong>
              <p>Shift + Enter 换行</p></label
            >
            <input
              id="enter-send"
              type="checkbox"
              :checked="store.settings.enterToSend"
              @change="
                preferences({
                  enterToSend: ($event.target as HTMLInputElement).checked,
                })
              "
            />
          </div>
          <div v-if="!androidApp" class="toggle-row">
            <label for="cancel-hidden"
              ><strong>切到后台时停止生成</strong></label
            >
            <input
              id="cancel-hidden"
              type="checkbox"
              :checked="store.settings.cancelWhenHidden"
              @change="
                preferences({
                  cancelWhenHidden: ($event.target as HTMLInputElement).checked,
                })
              "
            />
          </div>
          <div class="toggle-row reply-speed-row">
            <label for="reply-speed"
              ><strong>回复速度</strong>
              <p>分条消息之间的停顿；聊天时仍可继续发送</p></label
            >
            <select
              id="reply-speed"
              :value="store.settings.replySpeed ?? 'natural'"
              @change="
                preferences({
                  replySpeed: ($event.target as HTMLSelectElement)
                    .value as ReplySpeed,
                })
              "
            >
              <option value="slow">慢速</option>
              <option value="natural">自然（默认）</option>
              <option value="fast">快速</option>
            </select>
          </div>
        </div>
        <h2 class="settings-group-title">其他</h2>
        <div class="settings-group">
          <button
            type="button"
            class="settings-row background-row"
            @click="openSection('background')"
          >
            <span class="settings-row-icon"><Bell :size="19" /></span>
            <span class="settings-row-copy"><strong>后台与通知</strong></span>
            <ChevronRight :size="17" aria-hidden="true" />
          </button>
        </div>
      </section>

      <section
        v-else-if="section === 'background'"
        class="settings-subpage settings-background"
        aria-label="后台与通知"
      >
        <BackgroundExecutionSettings />
      </section>

      <section
        v-else-if="section === 'backup'"
        class="settings-subpage settings-backup"
        aria-label="数据与备份"
      >
        <div class="settings-block local-data-block" :aria-busy="statsLoading">
          <div class="block-heading">
            <h2><Database :size="16" />本机数据</h2>
            <span class="block-note">仅保存在当前设备</span>
          </div>
          <div class="data-stats">
            <div>
              <strong>{{ store.conversations.length }}</strong
              ><span>对话</span>
            </div>
            <div>
              <strong>{{ statsLoading ? "—" : messageCount }}</strong
              ><span>消息</span>
            </div>
            <div>
              <strong>{{ store.personas.length }}</strong
              ><span>伙伴</span>
            </div>
            <div>
              <strong>{{
                estimate?.usage !== undefined
                  ? (estimate.usage / 1024 / 1024).toFixed(1)
                  : "—"
              }}</strong
              ><span>MB 存储占用</span>
            </div>
          </div>
        </div>

        <div class="settings-block backup-actions-block">
          <h2>备份与恢复</h2>
          <div class="backup-actions">
            <button
              class="backup-action"
              aria-label="导出脱敏备份"
              :disabled="busy || hasActive"
              @click="exportData"
            >
              <span class="backup-action-icon"><Download :size="19" /></span>
              <span class="backup-action-copy"
                ><strong>导出脱敏备份</strong
                ><small>保存聊天、伙伴和设置，不含 Key</small></span
              >
              <ChevronRight :size="16" aria-hidden="true" />
            </button>
            <button
              class="backup-action"
              aria-label="从备份恢复"
              :disabled="busy || hasActive"
              @click="importInput?.click()"
            >
              <span class="backup-action-icon"><Upload :size="19" /></span>
              <span class="backup-action-copy"
                ><strong>从备份恢复</strong
                ><small>导入 JSON 备份，替换本机数据</small></span
              >
              <ChevronRight :size="16" aria-hidden="true" />
            </button>
            <input
              ref="importInput"
              type="file"
              accept=".json,application/json"
              class="sr-only"
              aria-label="选择备份文件"
              @change="importData"
            />
          </div>
          <p class="help-text backup-notice" role="status">
            <template v-if="busy">正在处理，请稍候…</template>
            <template v-else
              >恢复前请先备份，恢复后需重新输入连接凭据。</template
            >
          </p>
        </div>

        <div
          v-if="authState.status === 'authenticated'"
          class="settings-block account-sync-block"
        >
          <div class="block-heading">
            <h2><RefreshCw :size="16" />账号同步</h2>
            <span
              class="block-note"
              :class="{ 'error-text': store.cloudSyncError }"
              >{{
                store.cloudSyncing
                  ? "同步中…"
                  : store.cloudSyncError
                    ? "需要处理"
                    : "自动加密同步"
              }}</span
            >
          </div>
          <p class="help-text">
            伙伴、记忆、连接与 Key
            随账号加密同步；普通聊天记录保存在本机，请单独备份。
          </p>
          <p v-if="store.cloudSyncError" class="error-text" role="alert">
            {{ store.cloudSyncError }}
          </p>
          <div class="subpage-actions">
            <button
              class="btn secondary"
              :disabled="store.cloudSyncing || busy || hasActive"
              @click="syncAccountData"
            >
              <RefreshCw :size="15" />{{
                store.cloudSyncing ? "正在同步…" : "同步账号数据"
              }}
            </button>
            <template v-if="store.cloudSyncConflict">
              <button
                class="btn"
                :disabled="store.cloudSyncing || busy || hasActive"
                @click="resolveCloudConflict('cloud')"
              >
                使用云端版本
              </button>
              <button
                class="btn"
                :disabled="store.cloudSyncing || busy || hasActive"
                @click="resolveCloudConflict('local')"
              >
                保留本机版本
              </button>
            </template>
          </div>
        </div>

        <div class="settings-group backup-storage">
          <div class="toggle-row storage-row">
            <div>
              <strong><HardDrive :size="16" />持久存储</strong>
              <p>
                {{
                  persistent ? "已开启，仍建议定期备份" : "减少浏览器自动清理"
                }}
              </p>
            </div>
            <button
              class="btn small"
              :disabled="persistent"
              @click="persistStorage"
            >
              <Check v-if="persistent" :size="14" />{{
                persistent ? "已开启" : "申请保留"
              }}
            </button>
          </div>
        </div>
      </section>

      <section
        v-else-if="section === 'diagnostics'"
        class="settings-subpage"
        aria-label="使用与诊断"
      >
        <h2 class="settings-group-title">版本与更新</h2>
        <div class="settings-block">
          <div class="usage-footer">
            <div class="version-copy">
              <AdminEntryTrigger>
                <span class="build-version">版本 {{ buildLabel }}</span>
                <span v-if="buildTimeLabel" class="build-time"
                  >构建于 {{ buildTimeLabel }}</span
                >
              </AdminEntryTrigger>
            </div>
            <button
              class="btn small"
              :disabled="updateBusy"
              @click="checkUpdate"
            >
              <RefreshCw :size="14" />{{ updateBusy ? "检查中…" : "检查更新" }}
            </button>
          </div>
          <div class="usage-footer">
            <span class="help-text">熟悉聊天、伙伴与个人主页入口</span>
            <button class="btn small" type="button" @click="requestOnboarding">
              重新查看新手引导
            </button>
          </div>
          <p v-if="updateStatus" class="help-text update-status" role="status">
            {{ updateStatus }}
            <button
              v-if="updateUrl"
              type="button"
              @click="openRelease(updateUrl)"
            >
              下载更新
            </button>
            <button
              v-if="updateNotesUrl"
              type="button"
              @click="openRelease(updateNotesUrl)"
            >
              更新说明
            </button>
          </p>
        </div>

        <template v-if="failedRuns.length">
          <h2 class="settings-group-title">异常任务</h2>
          <div class="settings-block">
            <div class="diagnostics">
              <div
                v-for="run in failedRuns.slice(0, 5)"
                :key="run.id"
                class="diagnostic-row"
              >
                <AlertCircle :size="15" />
                <div>
                  <strong>{{ run.errorCode || "TASK_FAILED" }}</strong>
                  <p>
                    {{ run.errorMessage || "任务执行失败，请检查连接与凭据。" }}
                  </p>
                </div>
                <RouterLink to="/tasks" aria-label="查看任务诊断"
                  ><ExternalLink :size="14"
                /></RouterLink>
              </div>
            </div>
          </div>
        </template>
      </section>

      <section
        v-else-if="section === 'privacy'"
        class="settings-subpage"
        aria-label="隐私与安全"
      >
        <h2 class="settings-group-title">数据与凭据</h2>
        <div class="settings-block">
          <p class="privacy-copy">
            Key 在本机与账号云端加密保存，备份不包含凭据。
          </p>
          <p class="help-text">
            本地加密无法防止恶意扩展或运行中的页面攻击。主动来信会在服务器保存有限上下文与来信。清空本机不会删除云端资料。
          </p>
        </div>
        <div class="settings-group">
          <RouterLink
            class="settings-row"
            :to="{ path: '/legal/terms', query: { from: 'settings' } }"
          >
            <span class="settings-row-icon"><FileText :size="19" /></span>
            <span class="settings-row-copy"><strong>用户协议</strong></span>
            <ChevronRight :size="17" aria-hidden="true" />
          </RouterLink>
          <RouterLink
            class="settings-row"
            :to="{ path: '/legal/privacy', query: { from: 'settings' } }"
          >
            <span class="settings-row-icon"><ShieldCheck :size="19" /></span>
            <span class="settings-row-copy"><strong>隐私政策</strong></span>
            <ChevronRight :size="17" aria-hidden="true" />
          </RouterLink>
        </div>
        <button
          class="btn danger clear-data"
          :disabled="busy || hasActive"
          @click="clearAll"
        >
          <Trash2 :size="15" />删除当前账号数据
        </button>
      </section>
    </template>

    <AppDialog
      v-if="profileEditing"
      title="编辑个人资料"
      @close="closeProfileEditor"
    >
      <form
        id="profile-edit-form"
        class="profile-edit-form"
        @submit.prevent="finishProfileEditing"
      >
        <div class="profile-avatar-editor">
          <button
            class="avatar-upload"
            type="button"
            aria-label="上传我的头像"
            :disabled="avatarBusy"
            @click="avatarInput?.click()"
          >
            <UserAvatar
              :avatar="userAvatar"
              :name="store.settings.userName"
              :size="64"
            /><span class="avatar-camera"><Camera :size="14" /></span>
          </button>
          <div>
            <button
              class="btn small"
              type="button"
              :disabled="avatarBusy"
              @click="avatarInput?.click()"
            >
              {{ avatarBusy ? "处理中…" : "更换头像" }}</button
            ><button
              v-if="userAvatar"
              class="btn small"
              type="button"
              aria-label="移除我的头像"
              :disabled="avatarBusy"
              @click="userAvatar = ''"
            >
              移除
            </button>
          </div>
          <input
            ref="avatarInput"
            class="sr-only"
            type="file"
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            aria-label="我的头像文件"
            @change="uploadAvatar"
          />
        </div>
        <div class="field">
          <label for="user-name">昵称</label
          ><input
            id="user-name"
            v-model="userName"
            autocomplete="nickname"
            maxlength="40"
            required
            :disabled="profileSaving"
          />
        </div>
        <div class="field">
          <label for="user-signature">个性签名</label
          ><textarea
            id="user-signature"
            v-model="userSignature"
            maxlength="500"
            rows="3"
            :disabled="profileSaving"
          ></textarea>
        </div>
      </form>
      <template #footer
        ><button
          class="btn"
          :disabled="profileSaving"
          @click="closeProfileEditor"
        >
          取消</button
        ><button
          class="btn primary"
          form="profile-edit-form"
          type="submit"
          :disabled="profileSaving"
        >
          {{ profileSaving ? "保存中…" : "保存" }}
        </button></template
      >
    </AppDialog>
  </div>
  <AvatarCropper
    v-if="avatarCropImage"
    :image="avatarCropImage"
    @close="cancelAvatarCrop"
    @save="confirmAvatarCrop"
  />
</template>

<style scoped>
.settings-home {
  width: min(760px, 100%);
  margin: 0 auto;
  padding: calc(20px * var(--ui-space-scale, 1))
    calc(18px * var(--ui-space-scale, 1)) calc(32px * var(--ui-space-scale, 1));
}
.settings-index {
  width: min(900px, 100%);
  padding: calc(24px * var(--ui-space-scale, 1))
    calc(28px * var(--ui-space-scale, 1)) calc(36px * var(--ui-space-scale, 1));
}
.settings-page-heading {
  margin-bottom: calc(18px * var(--ui-space-scale, 1));
}
.settings-page-heading h1 {
  font-size: calc(23px * var(--ui-font-scale, 1));
  font-weight: 600;
  letter-spacing: -0.5px;
}
.settings-page-heading p {
  margin-top: 6px;
  color: var(--muted);
  font-size: calc(13px * var(--ui-font-scale, 1));
}
.settings-profile {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: calc(14px * var(--ui-space-scale, 1));
  width: 100%;
  min-height: 86px;
  padding: calc(17px * var(--ui-space-scale, 1))
    calc(18px * var(--ui-space-scale, 1));
  margin-bottom: 24px;
  border: 1px solid color-mix(in srgb, var(--line) 65%, transparent);
  border-radius: 24px;
  background: var(--panel);
  text-align: left;
}
.settings-profile:hover {
  background: var(--surface-hover);
}
.settings-profile-copy {
  display: grid;
  gap: 4px;
  min-width: 0;
  flex: 1;
}
.settings-profile-copy strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: calc(17px * var(--ui-font-scale, 1));
  font-weight: 600;
}
.settings-profile-copy > span {
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.settings-profile-copy .profile-eyebrow {
  font-size: calc(10px * var(--ui-font-scale, 1));
  letter-spacing: 0.08em;
}
.profile-overview {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  grid-column: 1 / -1;
  gap: 6px 18px;
  margin-top: 5px;
  padding-top: 16px;
  border-top: 1px solid color-mix(in srgb, var(--line) 60%, transparent);
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.profile-overview strong {
  font-weight: 500;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.profile-sync-state {
  margin-left: auto;
}
.settings-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: calc(16px * var(--ui-space-scale, 1));
  align-items: start;
  grid-template-areas: "appearance chat" "secondary secondary";
}
.appearance-panel {
  grid-area: appearance;
}
.chat-panel {
  grid-area: chat;
}
.settings-group {
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
}
.settings-group .settings-panel + .settings-panel {
  border-top: 1px solid var(--line);
}
.settings-panel {
  min-width: 0;
  border: 1px solid color-mix(in srgb, var(--line) 65%, transparent);
  border-radius: 22px;
  background: var(--panel);
  overflow: hidden;
}
section.settings-panel {
  padding: calc(18px * var(--ui-space-scale, 1));
}
.settings-panel h2 {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: calc(14px * var(--ui-font-scale, 1));
  font-weight: 600;
  margin: 0 0 calc(18px * var(--ui-space-scale, 1));
}
.settings-group-title {
  margin: 0;
  padding: 10px 3px 0;
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
  font-weight: 500;
  letter-spacing: 0.02em;
}
.settings-row {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: calc(12px * var(--ui-space-scale, 1));
  width: 100%;
  min-height: 56px;
  padding: calc(12px * var(--ui-space-scale, 1))
    calc(16px * var(--ui-space-scale, 1));
  border: 0;
  background: transparent;
  color: var(--ink);
  font: inherit;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
.settings-row:hover {
  background: var(--surface-hover);
}
.about-entry {
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
}
.settings-row > svg {
  flex-shrink: 0;
  color: var(--muted);
}
.settings-group > .settings-row + .settings-row,
.settings-group > .toggle-row + .settings-row,
.settings-group > .settings-row + .toggle-row {
  border-top: 1px solid var(--line);
}
.settings-row-icon {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  color: var(--muted);
}
.settings-row-copy {
  display: grid;
  gap: 3px;
  flex: 1;
  min-width: 0;
}
.settings-row-copy strong {
  overflow: hidden;
  font-size: calc(14px * var(--ui-font-scale, 1));
  font-weight: 500;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.settings-row-copy small {
  overflow: hidden;
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
  white-space: nowrap;
  text-overflow: ellipsis;
}
.settings-group > .toggle-row {
  min-height: 58px;
  padding: calc(13px * var(--ui-space-scale, 1))
    calc(16px * var(--ui-space-scale, 1));
}
.settings-group > .toggle-row strong {
  font-size: calc(14px * var(--ui-font-scale, 1));
  font-weight: 500;
}
.settings-group > .toggle-row p {
  margin-top: 3px;
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.reply-speed-row {
  gap: 12px;
}
.reply-speed-row label {
  flex: 1;
  min-width: 0;
}
.reply-speed-row select {
  flex: 0 0 auto;
  width: 118px;
  max-width: 45%;
}
.settings-logout {
  margin-top: calc(16px * var(--ui-space-scale, 1));
}
.settings-logout .settings-row-icon,
.settings-logout .settings-row-copy strong,
.settings-logout .disclosure-icon,
.settings-logout summary > span:nth-child(2) {
  color: var(--danger);
}
.row-note {
  flex-shrink: 0;
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
  font-weight: 400;
}
.settings-subpage-heading {
  position: sticky;
  top: 0;
  z-index: 3;
  display: grid;
  grid-template-columns: 38px minmax(0, 1fr) 38px;
  align-items: center;
  gap: 4px;
  margin: calc(-4px * var(--ui-space-scale, 1)) 0
    calc(12px * var(--ui-space-scale, 1));
  padding: calc(4px * var(--ui-space-scale, 1)) 0
    calc(8px * var(--ui-space-scale, 1));
  background: color-mix(in srgb, var(--bg) 90%, transparent);
  backdrop-filter: blur(10px);
}
.settings-subpage-heading h1 {
  margin: 0;
  font-size: calc(18px * var(--ui-font-scale, 1));
  font-weight: 600;
  text-align: center;
}
.settings-back {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: var(--ink);
  cursor: pointer;
}
.settings-back:hover {
  background: var(--soft);
}
.settings-back-spacer {
  width: 38px;
}
.settings-subpage {
  display: grid;
  gap: calc(16px * var(--ui-space-scale, 1));
}
.settings-block {
  display: grid;
  gap: calc(12px * var(--ui-space-scale, 1));
  padding: calc(18px * var(--ui-space-scale, 1))
    calc(16px * var(--ui-space-scale, 1));
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
}
.settings-block h2 {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  font-size: calc(13px * var(--ui-font-scale, 1));
  font-weight: 500;
  color: var(--ink);
}
.settings-block h2 > svg {
  color: var(--muted);
}
.settings-appearance {
  gap: calc(12px * var(--ui-space-scale, 1));
}
.appearance-preview {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: calc(14px * var(--ui-space-scale, 1))
    calc(16px * var(--ui-space-scale, 1));
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--custom-chat-canvas, var(--soft));
  background-image: var(--custom-theme-background, none);
  background-size: cover;
  background-position: center;
}
.appearance-preview-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  width: 100%;
  margin-bottom: 2px;
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.appearance-preview-heading > span:first-child {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.appearance-preview-heading > span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.appearance-message {
  max-width: 88%;
  padding: 9px 12px;
  border-radius: 12px 12px 12px 3px;
  background: var(--custom-chat-message, var(--panel));
  color: var(--ink);
  font-size: calc(12px * var(--ui-font-scale, 1));
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.appearance-message.self {
  align-self: flex-end;
  border-radius: 12px 12px 3px 12px;
  background: var(--custom-chat-self, var(--chat-user));
}
.appearance-message p {
  margin: 6px 0 0;
}
.settings-theme-block {
  padding: calc(16px * var(--ui-space-scale, 1));
}
.settings-layout-block {
  padding: calc(14px * var(--ui-space-scale, 1))
    calc(16px * var(--ui-space-scale, 1));
}
.settings-themes {
  gap: 16px;
}
.layout-help {
  margin-top: 10px;
  color: var(--muted);
}
.subpage-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 2px;
}
.subpage-actions .btn {
  flex: 1;
  min-width: 140px;
  min-height: 40px;
  border-radius: 12px;
}
.settings-background :deep(.background-execution) {
  margin: 0;
}
.settings-subpage .data-stats {
  padding: 4px 0 12px;
}
.settings-subpage .data-stats strong {
  font-size: calc(19px * var(--ui-font-scale, 1));
  font-weight: 550;
}
.settings-block > .usage-footer + .usage-footer {
  padding-top: calc(12px * var(--ui-space-scale, 1));
  border-top: 1px solid var(--line);
}
.settings-block > .usage-footer .version-copy {
  display: grid;
  gap: 3px;
}
.settings-subpage .clear-data {
  width: 100%;
  min-height: 48px;
  margin-top: 4px;
  border-radius: 14px;
}
.settings-panel h2 > svg {
  color: var(--muted);
}
.theme-picker,
.layout-picker,
.bubble-picker {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.theme-picker legend,
.layout-picker legend,
.bubble-picker legend {
  padding: 0;
  margin-bottom: 12px;
  font-size: calc(13px * var(--ui-font-scale, 1));
  font-weight: 500;
  color: var(--ink);
}
.theme-picker legend {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  margin-bottom: 10px;
}
.theme-system-choice {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 4px 8px;
  border: 1px solid var(--line);
  border-radius: 9px;
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
  font-weight: 400;
  white-space: nowrap;
  cursor: pointer;
}
.theme-system-choice.selected {
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
  background: color-mix(in srgb, var(--accent) 8%, transparent);
  color: var(--ink);
}
.theme-system-choice input {
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--accent);
  cursor: pointer;
}
.theme-system-choice:focus-within {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.theme-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 24px 12px;
}
.theme-choice {
  position: relative;
  display: grid;
  gap: 8px;
  min-width: 0;
  padding: 0;
  align-content: start;
  justify-items: center;
  cursor: pointer;
}
.theme-choice.selected .theme-preview {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.theme-choice:focus-within,
.layout-choice:focus-within {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.theme-choice input,
.layout-choice input {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
.theme-name {
  width: 100%;
  overflow-wrap: anywhere;
  font-size: calc(13px * var(--ui-font-scale, 1));
  text-align: center;
  color: var(--ink);
}
.theme-use {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: min(72px, 100%);
  min-height: 44px;
  padding: 6px 14px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--panel);
  color: var(--ink);
  font-size: calc(13px * var(--ui-font-scale, 1));
}
.selected .theme-use {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}
@media (max-width: 360px) {
  .theme-options {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (min-width: 761px) {
  .theme-options {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.layout-picker {
  margin-top: 0;
}
.layout-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  border-radius: 14px;
  background: var(--soft);
}
.bubble-options {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.layout-choice {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 40px;
  padding: 7px 4px;
  border: 1px solid transparent;
  border-radius: 11px;
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
  cursor: pointer;
}
.layout-choice.selected {
  border-color: var(--line);
  background: var(--panel);
  color: var(--ink);
  box-shadow: 0 1px 3px #0000000a;
  font-weight: 500;
}
.layout-picker:disabled .layout-choice,
.layout-choice input:disabled {
  cursor: progress;
}
.layout-preview {
  display: grid;
  gap: 3px;
  width: 13px;
  flex-shrink: 0;
}
.layout-preview > span {
  height: 1.5px;
  border-radius: 1px;
  background: currentColor;
}
.layout-preview.compact {
  gap: 2px;
}
.layout-preview.comfortable {
  gap: 4px;
}
.chat-panel .toggle-row {
  min-height: 58px;
  padding: calc(12px * var(--ui-space-scale, 1)) 0;
  gap: 12px;
}
.chat-panel .toggle-row strong {
  font-size: calc(13px * var(--ui-font-scale, 1));
  font-weight: 400;
}
.chat-panel .toggle-row p {
  font-size: calc(11px * var(--ui-font-scale, 1));
  margin-top: 3px;
}
.settings-nested {
  border-top: 1px solid var(--line);
  margin-top: 3px;
}
summary {
  list-style: none;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
summary::-webkit-details-marker {
  display: none;
}
.settings-nested > summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 48px;
  gap: 10px;
  font-size: calc(13px * var(--ui-font-scale, 1));
}
summary > svg:last-child {
  color: var(--muted);
  transition: transform 0.15s;
}
details[open] > summary > svg:last-child {
  transform: rotate(90deg);
}
.settings-expanded {
  padding: 4px 0 0;
}
.settings-expanded :deep(.background-execution) {
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}
.settings-expanded :deep(.section-heading) {
  margin: 0;
}
.settings-expanded :deep(h2) {
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.settings-secondary {
  grid-area: secondary;
  display: grid;
  gap: 12px;
}
.logout-button {
  margin-top: calc(12px * var(--ui-space-scale, 1));
}
.settings-disclosure > summary {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: calc(16px * var(--ui-space-scale, 1));
  min-height: 68px;
  font-size: calc(13px * var(--ui-font-scale, 1));
}
.settings-disclosure > summary > span:nth-child(2) {
  flex: 1;
}
.settings-summary-copy {
  min-width: 0;
}
.settings-summary-copy strong {
  font-size: calc(14px * var(--ui-font-scale, 1));
  font-weight: 500;
}
.settings-summary-copy small {
  display: block;
  margin-top: 3px;
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
  overflow-wrap: anywhere;
}
.settings-disclosure > summary:hover {
  background: var(--surface-hover);
}
.disclosure-icon {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  color: var(--muted);
  width: 32px;
  height: 32px;
  border-radius: 11px;
  background: var(--soft);
}
.disclosure-body {
  border-top: 1px solid var(--line);
  padding: calc(14px * var(--ui-space-scale, 1))
    calc(16px * var(--ui-space-scale, 1)) calc(18px * var(--ui-space-scale, 1));
}
.data-disclosure > .disclosure-body,
.usage-disclosure > .disclosure-body {
  padding-block: 18px;
}
.cloud-sync {
  margin-bottom: 18px;
  padding-bottom: 18px;
  border-bottom: 1px solid var(--line);
}
.cloud-sync h3 {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0 0 8px;
  font-size: calc(13px * var(--ui-font-scale, 1));
  font-weight: 500;
}
.cloud-sync h3 > svg {
  flex-shrink: 0;
  color: var(--muted);
}
.cloud-sync > .data-buttons {
  margin: 12px 0 0;
}
.cloud-sync > .data-buttons > .btn:first-child {
  grid-column: 1 / -1;
}
.cloud-sync > .error-text {
  margin-top: 8px;
  overflow-wrap: anywhere;
}
.data-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px 8px;
  padding: 2px 0 18px;
  text-align: center;
}
.data-stats > div {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.data-stats strong {
  display: block;
  font-size: calc(18px * var(--ui-font-scale, 1));
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
  overflow-wrap: anywhere;
}
.data-stats span {
  font-size: calc(10px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.data-buttons {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.data-buttons .btn {
  flex: 1;
  font-size: calc(11px * var(--ui-font-scale, 1));
  padding: 9px 8px;
}
.data-disclosure .data-buttons {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.data-disclosure .data-buttons .btn {
  min-width: 0;
  min-height: 40px;
  white-space: normal;
}
.data-disclosure .data-buttons .btn > svg {
  flex-shrink: 0;
}
.help-text {
  font-size: calc(11px * var(--ui-font-scale, 1));
  line-height: 1.7;
}
.storage-row {
  border-top: 1px solid var(--line);
  margin-top: 14px;
  padding: 14px 0 0;
  flex-wrap: wrap;
  gap: 12px;
}
.storage-row > div {
  flex: 1 1 160px;
  min-width: 0;
}
.storage-row > .btn {
  flex-shrink: 0;
  margin-left: auto;
}
.storage-row strong {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.storage-row p {
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.settings-backup {
  gap: calc(12px * var(--ui-space-scale, 1));
}
.block-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.block-note {
  color: var(--muted);
  font-size: calc(10px * var(--ui-font-scale, 1));
}
.local-data-block .data-stats {
  padding: 8px 0 2px;
}
.local-data-block .data-stats > div + div {
  border-left: 1px solid var(--line);
}
.backup-actions-block {
  gap: 0;
  padding-bottom: 0;
}
.backup-actions-block > h2 {
  margin-bottom: 8px;
}
.backup-action {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-width: 0;
  padding: 14px 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.backup-action + .backup-action {
  border-top: 1px solid var(--line);
}
.backup-action:hover:not(:disabled) .backup-action-copy strong {
  color: var(--accent);
}
.backup-action:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
  border-radius: 8px;
}
.backup-action:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.backup-action-icon {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 38px;
  height: 38px;
  border-radius: 11px;
  background: var(--soft);
  color: var(--accent);
}
.backup-action-copy {
  display: grid;
  gap: 5px;
  flex: 1;
  min-width: 0;
}
.backup-action-copy strong {
  font-size: calc(13px * var(--ui-font-scale, 1));
  font-weight: 500;
}
.backup-action-copy small {
  color: var(--muted);
  font-size: calc(10px * var(--ui-font-scale, 1));
  line-height: 1.5;
}
.backup-action > svg {
  flex-shrink: 0;
  color: var(--muted);
}
.backup-notice {
  padding: 10px 0 14px;
  border-top: 1px solid var(--line);
  color: var(--muted);
}
.account-sync-block .error-text {
  overflow-wrap: anywhere;
}
.backup-storage .storage-row {
  margin-top: 0;
  border-top: 0;
}
.usage-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}
.usage-footer > .help-text {
  flex: 1;
  min-width: 0;
}
.usage-footer > .btn {
  flex-shrink: 0;
}
.version-footer {
  border-top: 1px solid var(--line);
  margin-top: 16px;
  padding-top: 16px;
  align-items: flex-start;
}
.version-copy {
  flex: 1 1 200px;
  min-width: 0;
}
.version-copy :deep(.admin-entry-trigger) {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  width: 100%;
  min-width: 0;
  font-size: calc(11px * var(--ui-font-scale, 1));
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.build-version {
  color: var(--ink);
  font-weight: 500;
}
.version-footer > .btn {
  margin-left: auto;
}
.update-status {
  margin-top: 8px;
  overflow-wrap: anywhere;
}
.update-status button {
  padding: 0 2px;
  border: 0;
  color: var(--accent);
  background: transparent;
  font-size: inherit;
  text-decoration: underline;
}
.diagnostic-count {
  font-size: calc(11px * var(--ui-font-scale, 1));
  color: var(--danger);
}
.diagnostic-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  border-top: 1px solid var(--line);
  margin-top: 12px;
  padding-top: 12px;
  color: var(--danger);
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.diagnostic-row > div {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.diagnostic-row p {
  margin-top: 4px;
  color: var(--muted);
}
.privacy-copy {
  font-size: calc(12px * var(--ui-font-scale, 1));
  margin-bottom: 7px;
}
.clear-data {
  width: 100%;
  margin-top: 16px;
}
.profile-edit-form {
  display: grid;
  gap: 20px;
}
.profile-avatar-editor {
  display: flex;
  align-items: center;
  gap: 18px;
  padding-bottom: 4px;
}
.profile-avatar-editor > div {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}
.avatar-upload {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
  padding: 0;
  border: 0;
  border-radius: 20px;
  background: transparent;
}
.avatar-camera {
  position: absolute;
  bottom: -3px;
  right: -3px;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: 2px solid var(--panel);
  border-radius: 50%;
  background: var(--accent);
  color: var(--on-accent);
}
.profile-edit-form textarea {
  min-height: 94px;
}
@media (max-width: 760px) {
  .settings-home {
    padding: calc(18px * var(--ui-space-scale, 1))
      calc(16px * var(--ui-space-scale, 1)) 28px;
  }
  .settings-page-heading {
    margin-bottom: 14px;
  }
  .settings-page-heading h1 {
    font-size: calc(21px * var(--ui-font-scale, 1));
  }
  .settings-grid {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: "appearance" "chat" "secondary";
    gap: 16px;
  }
  .settings-profile {
    min-height: 80px;
    padding: 15px 16px;
    margin-bottom: 20px;
  }
  .settings-profile-copy strong {
    font-size: calc(16px * var(--ui-font-scale, 1));
  }
  .settings-panel h2 {
    margin-bottom: 14px;
  }
  .theme-choice {
    min-height: 58px;
  }
  .layout-choice {
    min-height: 40px;
  }
  .settings-secondary {
    gap: 10px;
  }
}
@media (max-width: 390px) {
  .settings-home {
    padding-inline: 14px;
  }
  .settings-profile {
    padding-inline: 16px;
  }
  .profile-overview {
    gap: 8px 12px;
  }
  .profile-sync-state {
    margin-left: 0;
  }
}
@media (max-width: 480px) {
  .usage-disclosure .data-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    row-gap: 18px;
  }
}
@media (prefers-reduced-motion: reduce) {
  summary > svg:last-child {
    transition: none;
  }
}
</style>
