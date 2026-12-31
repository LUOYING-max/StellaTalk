<script setup lang="ts">
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useId,
  watch,
} from "vue";
import {
  Bot,
  Bell,
  CalendarClock,
  Camera,
  Check,
  ChevronRight,
  Flower2,
  Link2,
  Moon,
  Settings2,
  Sparkles,
  Sun,
  Wrench,
} from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";
import ProfileEditor from "./ProfileEditor.vue";
import { isBackgroundMedia as isCoverImage, prepareBackground as prepareCover, BACKGROUND_ACCEPT } from "../core/media/background";
import BackgroundMedia from "./BackgroundMedia.vue";
import { authState } from "../core/auth/session";
import { announcementState } from "../core/announcements";
import { getMomentStats, type MomentStats } from "../core/moments";
import { peekMomentStats, readMomentStatsCache } from "../core/moments/stats-cache";
import { activeAccountId, db } from "../data/db";
import { useWorkspaceStore } from "../stores/workspace";
import type { AppTheme } from "../data/models";
import { BUILTIN_THEME_OPTIONS, getThemeLabel } from "../core/themes";

const props = defineProps<{ openingOffset?: number; suspended?: boolean; guided?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const store = useWorkspaceStore();
const preview = inject("stellatalk:swipe-preview", false);
const editing = ref(false);
const suspended = computed(() => props.suspended || editing.value);
const stats = ref<MomentStats>();
const statsLoading = ref(false);
const statsError = ref(false);
const dismissed = ref(false);
let generation = 0;
let statsGeneration = 0;
let statsRefreshTimer: ReturnType<typeof setTimeout> | undefined;
function refreshStatsQuietly() {
  clearTimeout(statsRefreshTimer);
  statsRefreshTimer = setTimeout(() => void loadStats(), 250);
}
const profileAvatarSize = computed(() => {
  if (store.settings.layoutSize === "compact") return 72;
  if (store.settings.layoutSize === "comfortable") return 80;
  return 76;
});
const panel = ref<HTMLElement>();
const swipeOffset = ref(0);
const dragging = ref(false);
const closing = ref(false);
const opening = computed(() => props.openingOffset !== undefined);
function panelWidth() {
  return (
    panel.value?.clientWidth ||
    (window.innerWidth <= 760 ? window.innerWidth : 420)
  );
}
const drawerOffset = computed(() =>
  opening.value
    ? Math.max(-panelWidth(), Math.min(0, props.openingOffset || 0))
    : swipeOffset.value,
);
const backdropAlpha = computed(
  () => Math.max(0, Math.min(1, 1 + drawerOffset.value / panelWidth())) / 3,
);
let closeTimer: ReturnType<typeof setTimeout> | undefined;
let focusManaged = false;
const savingTheme = ref(false);
const coverInput = ref<HTMLInputElement>();
const coverBusy = ref(false);
const coverFailed = ref(false);
const coverError = ref("");
const coverErrorId = useId();
let coverErrorTimer: ReturnType<typeof setTimeout> | undefined;
function clearCoverError() {
  clearTimeout(coverErrorTimer);
  coverErrorTimer = undefined;
  coverError.value = "";
}
function showCoverError(message: string) {
  clearCoverError();
  coverError.value = message;
  coverErrorTimer = setTimeout(clearCoverError, 4800);
}
let mounted = true;
const pressedPointers = new Set<number>();
let suppressSwipeClick = false;
let swipe:
  | {
      pointer: number;
      x: number;
      y: number;
      horizontal: boolean;
      startOffset: number;
      lastX: number;
      reversed: number;
      samples: { x: number; time: number }[];
    }
  | undefined;
function paintOffset(value: number) {
  swipeOffset.value = value;
  if (panel.value && !opening.value)
    panel.value.style.transform = `translate3d(${value}px, 0, 0)`;
}
function finishClose() {
  if (!closing.value) return;
  clearTimeout(closeTimer);
  closeTimer = undefined;
  closing.value = false;
  if (mounted) emit("close");
}
function onDrawerTransition(event: TransitionEvent) {
  if (event.target === panel.value && event.propertyName === "transform")
    finishClose();
}
function dismiss() {
  invalidateOperations();
  dismissed.value = true;
  editing.value = false;
  clearTimeout(closeTimer);
  closeTimer = undefined;
  closing.value = false;
  cancelSwipe();
  emit("close");
}
function animateClose(velocity: number) {
  invalidateOperations();
  dismissed.value = true;
  swipe = undefined;
  dragging.value = false;
  closing.value = true;
  const width = panelWidth();
  const duration = Math.round(
    Math.min(
      220,
      Math.max(130, (width + swipeOffset.value) / Math.max(-velocity, 1.8)),
    ),
  );
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    paintOffset(-width);
    finishClose();
    return;
  }
  if (panel.value) {
    panel.value.style.setProperty("--drawer-settle-duration", `${duration}ms`);
    panel.value.classList.remove("is-dragging");
    // 固定拖动的最后一帧，再开始松手动画，避免同一帧被浏览器合并。
    panel.value.getBoundingClientRect();
  }
  paintOffset(-width);
  // 后台 WebView 可能不派发 transitionend，保留有限时的收尾。
  closeTimer = setTimeout(finishClose, duration + 60);
}
function renderedOffset() {
  if (!panel.value) return swipeOffset.value;
  const transform = getComputedStyle(panel.value).transform;
  const matrix = transform.match(/^matrix(3d)?\((.+)\)$/);
  if (matrix) return Number(matrix[2]!.split(",")[matrix[1] ? 12 : 4]) || 0;
  return Number.parseFloat(
    transform.match(/translate3d\(([-.\d]+)/)?.[1] || "0",
  );
}
function cancelSwipe() {
  swipe = undefined;
  dragging.value = false;
  if (!closing.value) {
    panel.value?.style.removeProperty("--drawer-settle-duration");
    if (panel.value && swipeOffset.value) {
      panel.value.classList.remove("is-dragging");
      panel.value.getBoundingClientRect();
    }
    paintOffset(0);
  }
}
function trackPointer(event: PointerEvent) {
  if (opening.value || suspended.value) return;
  if (!pressedPointers.size) suppressSwipeClick = false;
  if (event.pointerType === "mouse") return;
  pressedPointers.add(event.pointerId);
  if (pressedPointers.size > 1 || event.isPrimary === false) cancelSwipe();
}
function beginSwipe(event: PointerEvent) {
  if (closing.value || opening.value || suspended.value) return;
  const target = event.target instanceof Element ? event.target : undefined;
  const control = target?.closest(
    'button,a,input,textarea,select,label,summary,[role="button"],[role="link"],[contenteditable]:not([contenteditable="false"])',
  );
  const swipeLink = target?.closest(".profile-links a,.profile-footer a");
  if (
    event.button !== 0 ||
    event.pointerType === "mouse" ||
    event.isPrimary === false ||
    pressedPointers.size > 1 ||
    !target ||
    (control && control !== swipeLink) ||
    window.getSelection()?.toString()
  )
    return;
  const startOffset = renderedOffset();
  swipe = undefined;
  dragging.value = false;
  paintOffset(startOffset);
  swipe = {
    pointer: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    horizontal: false,
    startOffset,
    lastX: event.clientX,
    reversed: 0,
    samples: [{ x: event.clientX, time: event.timeStamp }],
  };
}
function moveSwipe(event: PointerEvent) {
  if (!swipe || event.pointerId !== swipe.pointer) return;
  if (window.getSelection()?.toString()) {
    cancelSwipe();
    return;
  }
  const dx = event.clientX - swipe.x;
  const dy = Math.abs(event.clientY - swipe.y);
  if (!swipe.horizontal) {
    if (dy >= 8 && dy > Math.abs(dx) * 1.1) {
      cancelSwipe();
      return;
    }
    if (Math.abs(dx) < 7 || Math.abs(dx) < dy * 1.15) return;
    if (dx >= 0 && swipe.startOffset >= 0) {
      cancelSwipe();
      return;
    }
    swipe.horizontal = true;
    dragging.value = true;
    suppressSwipeClick = true;
    try {
      panel.value?.setPointerCapture?.(event.pointerId);
    } catch {
      // 部分 WebView 不支持捕获，仍由窗口监听完成当前手势。
    }
  }
  if (dy > Math.max(40, Math.abs(dx) * 0.85)) {
    cancelSwipe();
    return;
  }
  const step = event.clientX - swipe.lastX;
  if (step > 0) swipe.reversed += step;
  else if (step < 0) swipe.reversed = 0;
  swipe.lastX = event.clientX;
  swipe.samples.push({ x: event.clientX, time: event.timeStamp });
  swipe.samples = swipe.samples.filter(
    (sample) => event.timeStamp - sample.time <= 90,
  );
  paintOffset(Math.max(-panelWidth(), Math.min(0, swipe.startOffset + dx)));
  if (event.cancelable) event.preventDefault();
}
function finishSwipe(event: PointerEvent) {
  pressedPointers.delete(event.pointerId);
  if (!swipe || event.pointerId !== swipe.pointer) return;
  moveSwipe(event);
  if (!swipe) return;
  const first = swipe.samples[0];
  const elapsed = first ? event.timeStamp - first.time : 0;
  const velocity = elapsed > 0 ? (event.clientX - first!.x) / elapsed : 0;
  const distance = -swipeOffset.value;
  const threshold = Math.min(84, panelWidth() * 0.22);
  const shouldClose =
    swipe.horizontal &&
    swipe.reversed < 12 &&
    velocity < 0.2 &&
    (distance >= threshold || (distance >= 24 && velocity <= -0.45));
  if (shouldClose) animateClose(velocity);
  else cancelSwipe();
}
function cancelPointer(event: PointerEvent) {
  pressedPointers.delete(event.pointerId);
  if (swipe?.pointer === event.pointerId) cancelSwipe();
}
function consumeSwipeClick(event: MouseEvent) {
  if (!suppressSwipeClick || event.detail === 0) return;
  suppressSwipeClick = false;
  event.preventDefault();
  event.stopImmediatePropagation();
}
const previousFocus = document.activeElement as HTMLElement | null;
const themeIcons = { light: Sun, dark: Moon, starry: Sparkles, sakura: Flower2, system: Sun };
const themes = BUILTIN_THEME_OPTIONS.filter((theme) => theme.value !== "system")
  .map((theme) => ({ ...theme, icon: themeIcons[theme.value] }));
const entries = computed(() => [
  { path: "/moments", label: "我们的动态", icon: Camera },
  { path: "/settings/agent-tools", label: "MCP 商店", icon: Wrench },
  {
    path: "/announcements",
    label: "系统公告",
    icon: Bell,
    badge: announcementState.unreadCount || undefined,
  },
]);
const managementEntries = [
  { path: "/settings/personas", label: "AI 伙伴", icon: Bot },
  { path: "/settings/connections", label: "AI 连接", icon: Link2 },
  { path: "/tasks", label: "定时任务", icon: CalendarClock },
];
const activeTheme = computed(() => store.settings.activeCustomThemeId || store.settings.theme);
const themesExpanded = ref(false);
const customThemes = computed(() => themesExpanded.value ? store.settings.customThemes || [] : (store.settings.customThemes || []).slice(0, 4));
const customCover = computed(() =>
  !coverFailed.value && isCoverImage(store.settings.userCover)
    ? store.settings.userCover
    : "",
);
watch(
  () => store.settings.userCover,
  () => {
    coverFailed.value = false;
    clearCoverError();
  },
);

function chooseCover() {
  if (!coverBusy.value && !opening.value && !suspended.value && !preview)
    coverInput.value?.click();
}

function captureScope() {
  return {
    generation,
    status: authState.status,
    userId: authState.user?.id,
    token: authState.accessToken,
    accountId: activeAccountId(),
    database: db.settings.db,
  };
}
function currentScope(scope: ReturnType<typeof captureScope>) {
  return (
    mounted &&
    !dismissed.value &&
    !opening.value &&
    !preview &&
    scope.generation === generation &&
    scope.status === authState.status &&
    scope.userId === authState.user?.id &&
    scope.token === authState.accessToken &&
    scope.accountId === activeAccountId() &&
    scope.database === db.settings.db
  );
}
function invalidateOperations() {
  generation++;
  statsGeneration++;
  coverBusy.value = false;
  clearCoverError();
  savingTheme.value = false;
  statsLoading.value = false;
}
async function loadStats() {
  if (
    preview ||
    opening.value ||
    suspended.value ||
    dismissed.value ||
    authState.status !== "authenticated" ||
    !store.ready ||
    statsLoading.value
  )
    return;
  const scope = captureScope();
  const operation = ++statsGeneration;
  const current = () => currentScope(scope) && operation === statsGeneration;
  stats.value ??= peekMomentStats();
  statsLoading.value = !stats.value;
  statsError.value = false;
  try {
    const cached = await readMomentStatsCache();
    if (!current()) return;
    if (cached) {
      stats.value = cached;
      statsLoading.value = false;
    }
    const result = await getMomentStats();
    if (current()) stats.value = result;
  } catch {
    if (current()) statsError.value = !stats.value;
  } finally {
    if (current()) statsLoading.value = false;
  }
}
function editProfile() {
  if (opening.value || suspended.value || dismissed.value || preview) return;
  invalidateOperations();
  editing.value = true;
}
async function finishEditing() {
  editing.value = false;
  await nextTick();
  if (
    mounted &&
    !props.suspended &&
    !opening.value &&
    !dismissed.value &&
    !panel.value?.contains(document.activeElement)
  )
    panel.value
      ?.querySelector<HTMLElement>(".profile-avatar-link")
      ?.focus({ preventScroll: true });
}

async function uploadCover(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (
    !file ||
    coverBusy.value ||
    opening.value ||
    suspended.value ||
    dismissed.value ||
    preview
  )
    return;
  clearCoverError();
  coverBusy.value = true;
  const scope = captureScope();
  const previousCover = store.settings.userCover;
  try {
    const cover = await prepareCover(file);
    // 关闭面板或另一页更新封面后，不用旧的解码结果覆盖新资料。
    if (!currentScope(scope)) return;
    if (previousCover !== store.settings.userCover)
      throw new Error("封面已更新，请重新选择图片。");
    await store.setSettings({ userCover: cover });
  } catch (error) {
    if (currentScope(scope))
      showCoverError(error instanceof Error ? error.message : "封面保存失败，请重试。");
  } finally {
    if (currentScope(scope)) coverBusy.value = false;
  }
}

async function changeTheme(theme: AppTheme, customId = "") {
  if (
    savingTheme.value ||
    (theme === store.settings.theme && customId === (store.settings.activeCustomThemeId || "")) ||
    opening.value ||
    suspended.value ||
    dismissed.value ||
    preview
  )
    return;
  const scope = captureScope();
  savingTheme.value = true;
  try {
    await store.setSettings({ theme, activeCustomThemeId: customId });
  } catch (error) {
    if (currentScope(scope))
      store.notify(
        error instanceof Error ? error.message : "主题保存失败",
        "error",
      );
  } finally {
    if (currentScope(scope)) savingTheme.value = false;
  }
}

// 阻止脚本或辅助技术把键盘焦点移到弹层背后。
function onFocusIn(event: FocusEvent) {
  if (
    !props.guided &&
    !suspended.value &&
    !opening.value &&
    panel.value &&
    event.target instanceof Node &&
    !panel.value.contains(event.target)
  )
    panel.value.focus({ preventScroll: true });
}

// 抽屉保持键盘焦点，关闭后回到唤起入口。
function onKey(event: KeyboardEvent) {
  if (suspended.value || props.guided) return;
  if (event.key === "Escape") {
    event.preventDefault();
    dismiss();
    return;
  }
  if (event.key !== "Tab" || !panel.value || opening.value) return;
  const focusable = [
    ...panel.value.querySelectorAll<HTMLElement>(
      "button:not([disabled]),a[href],input:not([disabled]),textarea:not([disabled]),select:not([disabled]),summary,[tabindex]",
    ),
  ].filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(":disabled") &&
      !element.closest('[hidden],[inert],[aria-hidden="true"]') &&
      ![...panel.value!.querySelectorAll('details:not([open])')].some(
        (details) => details.contains(element) && element !== details.querySelector(':scope > summary'),
      ) &&
      element.getClientRects().length > 0,
  );
  const first = focusable[0];
  const last = focusable.at(-1);
  const outside = !panel.value.contains(document.activeElement);
  const atPanel = document.activeElement === panel.value;
  if (!first || !last) {
    event.preventDefault();
    panel.value.focus({ preventScroll: true });
  } else if (
    event.shiftKey &&
    (document.activeElement === first || atPanel || outside)
  ) {
    event.preventDefault();
    last.focus({ preventScroll: true });
  } else if (
    !event.shiftKey &&
    (document.activeElement === last || atPanel || outside)
  ) {
    event.preventDefault();
    first.focus({ preventScroll: true });
  }
}

async function activateFocus() {
  await nextTick();
  if (mounted && !opening.value && !suspended.value) {
    focusManaged = true;
    panel.value?.focus({ preventScroll: true });
  }
}
watch(opening, (value, previous) => {
  if (value) {
    invalidateOperations();
    editing.value = false;
    clearTimeout(closeTimer);
    closeTimer = undefined;
    closing.value = false;
    cancelSwipe();
    pressedPointers.clear();
  } else if (previous) void activateFocus();
});
watch(suspended, (value) => {
  if (value) {
    cancelSwipe();
    pressedPointers.clear();
  }
});
watch(
  () => props.suspended,
  (value) => {
    if (value) {
      editing.value = false;
      invalidateOperations();
    }
  },
);
watch(
  () => [authState.status, authState.user?.id, authState.accessToken],
  () => {
    invalidateOperations();
    editing.value = false;
    stats.value = peekMomentStats();
    statsError.value = false;
  },
  { flush: "sync" },
);
watch(
  () => [
    opening.value,
    suspended.value,
    authState.status,
    authState.user?.id,
    authState.accessToken,
    store.ready,
  ],
  () => {
    if (!stats.value) void loadStats();
  },
  { immediate: true },
);
onMounted(async () => {
  window.addEventListener("stellatalk:moments-changed", refreshStatsQuietly);
  document.addEventListener("keydown", onKey);
  document.addEventListener("focusin", onFocusIn);
  window.addEventListener("pointerdown", trackPointer, true);
  window.addEventListener("pointermove", moveSwipe, { passive: false });
  window.addEventListener("pointerup", finishSwipe);
  window.addEventListener("pointercancel", cancelPointer);
  await activateFocus();
});
onBeforeUnmount(() => {
  clearTimeout(statsRefreshTimer);
  window.removeEventListener("stellatalk:moments-changed", refreshStatsQuietly);
  mounted = false;
  invalidateOperations();
  clearTimeout(closeTimer);
  document.removeEventListener("keydown", onKey);
  document.removeEventListener("focusin", onFocusIn);
  window.removeEventListener("pointerdown", trackPointer, true);
  window.removeEventListener("pointermove", moveSwipe);
  window.removeEventListener("pointerup", finishSwipe);
  window.removeEventListener("pointercancel", cancelPointer);
  pressedPointers.clear();
  if (focusManaged && previousFocus?.isConnected)
    previousFocus.focus({ preventScroll: true });
});
</script>

<template>
  <Teleport to="body">
    <div
      class="profile-backdrop"
      :inert="suspended || undefined"
      :aria-hidden="suspended || undefined"
      :class="{ 'is-opening': opening, 'is-dragging': dragging }"
      :style="{ '--profile-backdrop-alpha': backdropAlpha }"
      @click.capture="consumeSwipeClick"
      @click.self="dismiss"
    >
      <section
        ref="panel"
        class="profile-drawer"
        :data-onboarding-profile="guided || undefined"
        :class="{
          'is-dragging': dragging,
          'is-closing': closing,
          'is-opening': opening,
        }"
        :style="{ transform: `translate3d(${drawerOffset}px, 0, 0)` }"
        tabindex="-1"
        role="dialog"
        :aria-modal="opening || suspended || guided ? undefined : true"
        aria-labelledby="profile-name"
        @pointerdown="beginSwipe"
        @transitionend="onDrawerTransition"
      >
        <button
          class="profile-dismiss"
          type="button"
          tabindex="-1"
          aria-label="关闭个人面板"
          @click="dismiss"
        >
          关闭个人面板
        </button>
        <div
          class="profile-cover"
          :data-theme="activeTheme"
          :aria-busy="coverBusy"
        >
          <BackgroundMedia
            v-if="customCover"
            class="profile-cover-image"
            :src="customCover"
            alt=""
            @error="coverFailed = true"
          />
          <Sparkles
            v-else-if="activeTheme === 'starry'"
            class="cover-mark"
            aria-hidden="true"
            :size="56"
            :stroke-width="0.7"
          />
          <Flower2
            v-else-if="activeTheme === 'sakura'"
            class="cover-mark"
            aria-hidden="true"
            :size="64"
            :stroke-width="0.7"
          />
          <div class="cover-actions">
            <button
              class="cover-action"
              type="button"
              aria-label="更换个人封面"
              title="更换个人封面"
              :aria-disabled="coverBusy"
              :aria-describedby="coverError ? coverErrorId : undefined"
              @click="chooseCover"
            >
              <Camera :size="19" :stroke-width="1.7" />
            </button>
          </div>
          <input
            ref="coverInput"
            type="file"
            :accept="BACKGROUND_ACCEPT"
            aria-label="个人封面文件"
            :aria-describedby="coverError ? coverErrorId : undefined"
            hidden
            @change="uploadCover"
          />
        </div>
        <div class="profile-content">
          <header class="profile-identity">
            <button
              type="button"
              aria-label="修改个人资料"
              class="profile-avatar-link"
              @click="editProfile"
            >
              <UserAvatar
                :avatar="store.settings.userAvatar"
                :name="store.settings.userName"
                :size="profileAvatarSize"
              />
            </button>
            <div class="profile-identity-copy">
              <div class="profile-name-row">
                <h1 id="profile-name">{{ store.settings.userName }}</h1>
              </div>
              <p v-if="store.settings.userSignature" class="profile-signature">
                {{ store.settings.userSignature }}
              </p>
            </div>
          </header>

          <section
            class="profile-statistics"
            aria-label="我的动态统计"
            :aria-busy="statsLoading"
          >
            <div class="profile-stats">
              <span
                ><strong>{{ stats?.postCount ?? "—" }}</strong
                ><small>动态</small></span
              >
              <span
                ><strong>{{ stats?.imageCount ?? "—" }}</strong
                ><small>图片</small></span
              >
              <span
                ><strong>{{ stats?.commentCount ?? "—" }}</strong
                ><small>评论</small></span
              >
            </div>
            <button
              v-if="statsError"
              type="button"
              class="profile-stats-retry"
              @click="loadStats"
            >
              统计暂未读取，点击重试
            </button>
          </section>

          <nav class="profile-links" aria-label="动态与服务">
            <RouterLink
              v-for="entry in entries"
              :key="entry.path"
              :to="entry.path"
              @click="dismiss"
            >
              <span class="profile-link-icon">
                <component :is="entry.icon" :size="21" :stroke-width="1.6" />
              </span>
              <span class="profile-link-label">{{ entry.label }}</span>
              <span
                v-if="entry.badge"
                class="profile-unread"
                :aria-label="`${entry.badge} 条未读公告`"
                >{{ entry.badge > 99 ? "99+" : entry.badge }}</span
              >
              <ChevronRight
                v-else
                class="profile-link-chevron"
                :size="17"
                :stroke-width="1.5"
              />
            </RouterLink>
          </nav>
          <nav class="profile-links profile-management" aria-label="伙伴与任务" data-onboarding="profile-settings">
            <RouterLink
              v-for="entry in managementEntries"
              :key="entry.path"
              :to="entry.path"
              :data-onboarding="
                entry.path === '/settings/connections' ? 'connections'
                  : entry.path === '/settings/personas' ? 'personas' : undefined
              "
              @click="dismiss"
            >
              <span class="profile-link-icon"
                ><component :is="entry.icon" :size="21" :stroke-width="1.6"
              /></span>
              <span class="profile-link-label">{{ entry.label }}</span>
              <ChevronRight
                class="profile-link-chevron"
                :size="17"
                :stroke-width="1.5"
              />
            </RouterLink>
          </nav>

          <details class="profile-themes" aria-labelledby="profile-theme-title">
            <summary><Sun :size="20" :stroke-width="1.6" /><span id="profile-theme-title">外观</span><small>{{ getThemeLabel(store.settings) }}</small><ChevronRight :size="16" /></summary>
            <div class="profile-theme-options">
              <button
                v-for="theme in themes"
                :key="theme.value"
                :aria-label="'切换' + theme.label + '主题'"
                :title="
                  theme.value === 'dark'
                    ? '婵娟之影 · 月色深色主题'
                    : theme.label
                "
                :aria-pressed="activeTheme === theme.value"
                :aria-disabled="savingTheme"
                @click="changeTheme(theme.value)"
              >
                <span class="profile-theme-swatch" :data-theme="theme.value">
                  <component :is="theme.icon" :size="18" :stroke-width="1.6" />
                  <Check
                    v-if="activeTheme === theme.value"
                    class="theme-selected"
                    :size="11"
                    :stroke-width="2.5"
                  />
                </span>
                <span class="profile-theme-label">{{ theme.label }}</span>
              </button>
              <button
                v-for="theme in customThemes"
                :key="theme.id"
                :aria-label="'切换' + theme.name + '主题'"
                :title="theme.name"
                :aria-pressed="activeTheme === theme.id"
                :aria-disabled="savingTheme"
                @click="changeTheme(store.settings.theme, theme.id)"
              >
                <span class="profile-theme-swatch" :style="{ background: theme.colors.background, color: theme.colors.accent }">
                  <Sparkles :size="18" />
                  <Check v-if="activeTheme === theme.id" class="theme-selected" :size="11" />
                </span>
                <span class="profile-theme-label">{{ theme.name }}</span>
              </button>
            </div>
            <button v-if="(store.settings.customThemes?.length || 0) > 4" class="btn" type="button" :aria-expanded="themesExpanded" @click="themesExpanded = !themesExpanded">{{ themesExpanded ? '收起主题' : `展开全部 ${store.settings.customThemes?.length} 个主题` }}</button>
          </details>
          <nav class="profile-footer" aria-label="设置" data-onboarding="settings">
            <RouterLink to="/settings/data" @click="dismiss"
              ><span class="profile-settings-icon"
                ><Settings2 :size="20" :stroke-width="1.6"
              /></span>
              <span>设置</span>
              <ChevronRight :size="16" :stroke-width="1.5"
            /></RouterLink>
          </nav>
        </div>
      </section>
    </div>
    <Transition name="toast">
      <div
        v-if="coverError && !suspended && !opening && !dismissed"
        :id="coverErrorId"
        class="app-toast error profile-cover-error"
        role="alert"
      >
        {{ coverError }}
      </div>
    </Transition>
  </Teleport>
  <ProfileEditor v-if="editing" @close="finishEditing" />
</template>

<style scoped>
.profile-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1800;
  display: flex;
  background: rgb(0 0 0 / var(--profile-backdrop-alpha, 0.333));
  transition: background-color 190ms cubic-bezier(0.22, 0.8, 0.25, 1);
}
.profile-backdrop.is-opening,
.profile-backdrop.is-dragging {
  transition: none;
}
.profile-drawer {
  touch-action: pan-y;
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(420px, 100%);
  height: var(--app-height, 100dvh);
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  color: var(--ink);
  background: var(--panel);
  box-shadow: 10px 0 48px #0002;
  transition: transform var(--drawer-settle-duration, 190ms)
    cubic-bezier(0.22, 0.8, 0.25, 1);
}
.profile-drawer.is-closing {
  pointer-events: none;
  will-change: transform;
}
.profile-drawer.is-dragging,
.profile-drawer.is-opening {
  transition: none;
  will-change: transform;
}
.profile-cover {
  position: relative;
  flex-shrink: 0;
  height: calc(
    clamp(180px, calc(var(--app-height, 100dvh) * 0.27), 256px) +
      env(safe-area-inset-top)
  );
  overflow: hidden;
  background:
    radial-gradient(ellipse at 80% 15%, #fff9, transparent 60%),
    linear-gradient(135deg, #e1e9eb, #ede8e0 65%, #f3eee8);
}
.profile-cover[data-theme="dark"] {
  background: linear-gradient(135deg, #283c43, #343543 60%, #47414a);
}
.profile-cover[data-theme="starry"] {
  background:
    radial-gradient(ellipse at 75% 20%, #49628b66, transparent 65%),
    linear-gradient(135deg, #17203c, #28324f);
  color: #bacaff;
}
.profile-cover[data-theme="sakura"] {
  background: linear-gradient(135deg, #eadde1, #f5e6e4 65%, #f5eee4);
  color: #b7758c;
}
.profile-cover-image {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.cover-actions {
  position: absolute;
  right: calc(22px * var(--ui-space-scale, 1));
  bottom: 22px;
  display: flex;
  gap: 8px;
}
.cover-action {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: #0004;
  color: #fff;
}
.cover-action:hover {
  background: #0009;
}
.cover-action[aria-disabled="true"] {
  opacity: 0.6;
  cursor: wait;
}
.cover-mark {
  position: absolute;
  right: 34px;
  top: calc(40px + env(safe-area-inset-top));
  opacity: 0.3;
  transform: rotate(-15deg);
}
.profile-dismiss {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
.profile-content {
  position: relative;
  display: flex;
  flex: 1 0 auto;
  flex-direction: column;
  gap: calc(24px * var(--ui-space-scale, 1));
  margin-top: -38px;
  padding: 0 calc(24px * var(--ui-space-scale, 1))
    calc(24px * var(--ui-space-scale, 1) + env(safe-area-inset-bottom));
}
.profile-identity {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: end;
  row-gap: calc(12px * var(--ui-space-scale, 1));
  min-width: 0;
}
.profile-avatar-link {
  justify-self: start;
  padding: 0;
  border: 0;
  background: none;
  border-radius: 50%;
}
.profile-avatar-link :deep(.user-avatar) {
  border: 4px solid var(--panel);
  border-radius: 50%;
  box-shadow: 0 2px 8px #0000000a;
}
.profile-identity-copy {
  grid-column: 1 / -1;
  min-width: 0;
}
.profile-name-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.profile-name-row h1 {
  min-width: 0;
  margin: 0;
  flex: 1;
  font-size: calc(23px * var(--ui-font-scale, 1));
  font-weight: 600;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.profile-signature {
  display: block;
  margin: 7px 0 0;
  font-size: calc(13px * var(--ui-font-scale, 1));
  color: var(--muted);
  line-height: 1.7;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.profile-statistics {
  display: grid;
  gap: 8px;
  margin-top: -6px;
}
.profile-cover-error {
  left: 50%;
  width: max-content;
  overflow-wrap: anywhere;
}
.profile-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.profile-stats > span {
  display: flex;
  align-items: baseline;
  justify-content: center;
  flex-wrap: wrap;
  gap: 7px;
  min-width: 0;
}
.profile-stats > span + span {
  border-left: 1px solid var(--line);
}
.profile-stats strong {
  font-size: calc(18px * var(--ui-font-scale, 1));
  font-weight: 600;
  overflow-wrap: anywhere;
}
.profile-stats small {
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.profile-stats-retry {
  justify-self: center;
  padding: 4px;
  border: 0;
  background: none;
  color: var(--muted);
  font-size: 11px;
}
.profile-management {
  margin-top: calc(-12px * var(--ui-space-scale, 1));
}
.profile-unread {
  justify-self: end;
  padding: 2px 5px;
  border-radius: 8px;
  background: var(--accent);
  color: var(--on-accent);
  font-size: 10px;
  white-space: nowrap;
}
.profile-links {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--panel);
}
.profile-links a {
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr) 17px;
  align-items: center;
  gap: calc(12px * var(--ui-space-scale, 1));
  min-height: max(52px, calc(56px * var(--ui-space-scale, 1)));
  padding: calc(10px * var(--ui-space-scale, 1))
    calc(14px * var(--ui-space-scale, 1));
  font-size: calc(14px * var(--ui-font-scale, 1));
  text-decoration: none;
}
.profile-links a + a {
  border-top: 1px solid var(--line);
}
.profile-links a:hover,
.profile-links a.router-link-active {
  background: var(--soft);
}
.profile-link-icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  color: var(--accent);
}
.profile-link-label {
  min-width: 0;
  font-weight: 500;
  line-height: 1.5;
}
.profile-link-chevron {
  color: var(--muted);
  opacity: 0.65;
}
.profile-themes {
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
  overflow: hidden;
}
.profile-themes summary {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  padding: 12px 14px;
  cursor: pointer;
  list-style: none;
  font-size: calc(13px * var(--ui-font-scale, 1));
  font-weight: 500;
}
.profile-themes summary::-webkit-details-marker { display: none; }
.profile-themes summary span { flex: 1; }
.profile-themes summary small { max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; color: var(--muted); }
.profile-themes summary > svg:last-child { transition: transform 150ms; }
.profile-themes[open] summary > svg:last-child { transform: rotate(90deg); }
.profile-themes[open] summary {
  border-bottom: 1px solid var(--line);
  color: var(--muted);
}
.profile-themes .profile-theme-options { padding: 12px; }
.profile-theme-options {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: calc(10px * var(--ui-space-scale, 1));
}
.profile-theme-options button {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-width: 0;
  min-height: 72px;
  padding: 10px 2px;
  border: 1px solid transparent;
  border-radius: 12px;
  background: var(--sidebar);
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
  line-height: 1.4;
}
.profile-theme-options button[aria-pressed="true"] {
  color: var(--ink);
  border-color: var(--accent);
  background: var(--soft);
}
.profile-theme-options button:hover {
  background: var(--soft);
}
.profile-theme-options button[aria-disabled="true"] {
  cursor: wait;
  opacity: 0.6;
}
.profile-theme-label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.profile-theme-swatch {
  position: relative;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 1px solid #dedede;
  border-radius: 9px;
  color: #595959;
  background: #fafafa;
}
.profile-theme-swatch[data-theme="dark"] {
  border-color: #363636;
  background: #242424;
  color: #ededed;
}
.profile-theme-swatch[data-theme="starry"] {
  border-color: #29334b;
  background: #12182a;
  color: #b5c6ff;
}
.profile-theme-swatch[data-theme="sakura"] {
  border-color: #ebd4dc;
  background: #faf8f5;
  color: #a55770;
}
.theme-selected {
  position: absolute;
  bottom: -3px;
  right: -4px;
  padding: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--on-accent);
}
.profile-footer {
  margin: 0;
}
.profile-footer a {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  padding: 8px calc(14px * var(--ui-space-scale, 1));
  border-radius: 12px;
  background: var(--sidebar);
  font-size: calc(13px * var(--ui-font-scale, 1));
  text-decoration: none;
}
.profile-footer a:hover,
.profile-footer a.router-link-active {
  background: var(--soft);
}
.profile-settings-icon {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  color: var(--muted);
}
.profile-footer a > svg:last-child {
  margin-left: auto;
  color: var(--muted);
}
@media (min-width: 761px) {
  .profile-cover-error {
    left: 210px;
    max-width: 388px;
  }
}
@media (max-width: 760px) {
  .profile-drawer {
    width: 100%;
  }
}
@media (max-height: 620px) {
  .profile-cover {
    height: calc(152px + env(safe-area-inset-top));
  }
  .profile-content {
    gap: calc(20px * var(--ui-space-scale, 1));
  }
}
@media (max-width: 350px) {
  .profile-content {
    padding-right: 20px;
    padding-left: 20px;
  }
  .cover-actions {
    right: 20px;
  }
  .profile-links a {
    padding-right: 12px;
    padding-left: 12px;
  }
  .profile-link-icon {
    width: 32px;
    height: 32px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .profile-drawer,
  .profile-backdrop {
    transition: none;
  }
}
</style>
