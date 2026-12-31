<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { Capacitor } from "@capacitor/core";
import { useRoute, useRouter } from "vue-router";
import {
  MessageCircle,
  ContactRound,
  Sparkles,
  WifiOff,
  Palette,
  LoaderCircle,
  Monitor,
} from "lucide-vue-next";
import ChatListPanel from "./components/ChatListPanel.vue";
import UserAvatar from "./components/UserAvatar.vue";
import ProfileDrawer from "./components/ProfileDrawer.vue";
import MobilePagePreview from "./components/MobilePagePreview.vue";
import SharedMediaInbox from "./components/SharedMediaInbox.vue";
import AppUpdatePrompt from "./components/AppUpdatePrompt.vue";
import AnnouncementNotice from "./components/AnnouncementNotice.vue";
import AppDialog from "./components/AppDialog.vue";
import AmbientBackdrop from "./components/AmbientBackdrop.vue";
import OnboardingGuide from "./components/OnboardingGuide.vue";
import { installRouteNavigation } from "./core/platform/route-navigation";
import { startProactiveService } from "./core/proactive";
import { startMomentsService, momentsState } from "./core/moments";
import { useWorkspaceStore } from "./stores/workspace";
import {
  startScheduler,
  schedulerRuntime,
  scanDueTasks,
  renewScheduleRuns,
} from "./core/scheduler";
import { renewRuntimeJobs } from "./core/security/runtime";
import {
  scanDailyMemories,
  startDailyMemoryService,
} from "./core/memory/daily";
import { credentials } from "./core/security/credentials";
import {
  installBackgroundExecution,
  retireLegacyTaskKeepalive,
} from "./core/platform/background";
import {
  clearNativeTasks,
  drainNativeTaskResults,
  getNativeTaskStatus,
  isNativeTaskPlatform,
  syncNativeTasks,
} from "./core/platform/native-tasks";
import { cancelAll, chatRuntime } from "./core/network/chat";
import { installIncomingMessageNotifications } from "./core/network/incoming-messages";
import type { AppTheme } from "./data/models";
import { activeAccountId } from "./data/db";
import { createSwipeNavigation } from "./core/platform/swipe-navigation";
import { createSwipeMotion } from "./core/platform/swipe-motion";
import { BUILTIN_THEME_OPTIONS } from "./core/themes";
import {
  applyAppTheme,
  setThemePreview,
  themePreview,
} from "./core/themes/runtime";
import { authState, initializeAuth, logoutAccount } from "./core/auth/session";
import { hasLegalConsent, legalConsentState } from "./core/legal/consent";
import {
  finishOnboarding,
  hasSeenOnboarding,
  onboardingState,
  type OnboardingOutcome,
} from "./core/onboarding";

const store = useWorkspaceStore();
const route = useRoute();
const router = useRouter();
const online = ref(navigator.onLine);
const authReady = ref(false);
const themeOpen = ref(false);
const profileOpen = ref(false);
const logoutConfirmation = ref(false);
const onboardingOpen = ref(false);
const onboardingPaused = ref(false);
const onboardingOwner = ref("");
let onboardingToken: string | null = null;
let onboardingRequested = false;
let onboardingOpening = false;
let onboardingTimer: ReturnType<typeof setTimeout> | undefined;
let onboardingObserver: MutationObserver | undefined;
const consentAccepted = computed(() => {
  void legalConsentState.revision;
  return hasLegalConsent(authState.user?.id);
});
const standaloneRoute = computed(
  () =>
    Boolean(route.meta.public) ||
    route.path === "/login" ||
    route.path === "/legal/consent",
);
const onboardingEligible = computed(
  () =>
    authReady.value &&
    store.ready &&
    !store.storageError &&
    authState.status === "authenticated" &&
    !!authState.user?.id &&
    consentAccepted.value &&
    !standaloneRoute.value &&
    !!route.matched.length,
);
let logoutSession:
  { userId: string | undefined; token: string | null } | undefined;
const swipeViewport = ref<HTMLElement>();
const mainContent = ref<HTMLElement>();
const swipeCurrent = ref<HTMLElement>();
const swipeNeighbor = ref<HTMLElement>();
const previewPath = ref<string>();
const profileOpeningOffset = ref<number>();
const swipeWidth = () => swipeViewport.value?.clientWidth || window.innerWidth;
const swipeMotion = createSwipeMotion({
  current: () => swipeCurrent.value,
  neighbor: () => swipeNeighbor.value,
  width: swipeWidth,
  preview: (destination) => {
    previewPath.value = destination?.path;
    if (destination?.profile) {
      profileOpeningOffset.value = -swipeWidth();
      profileOpen.value = true;
    } else if (profileOpeningOffset.value !== undefined) {
      profileOpen.value = false;
      profileOpeningOffset.value = undefined;
    }
  },
  profileOffset: (offset) => {
    profileOpeningOffset.value = offset;
  },
});
const pageSwipe = createSwipeNavigation({
  router,
  width: swipeWidth,
  drag: swipeMotion.drag,
  settle: swipeMotion.settle,
  reset: swipeMotion.reset,
  openProfile: () => {
    profileOpeningOffset.value = undefined;
    profileOpen.value = true;
  },
  blocked: () =>
    (profileOpen.value && profileOpeningOffset.value === undefined) ||
    themeOpen.value ||
    [
      ...document.querySelectorAll<HTMLElement>(
        '[role="dialog"],[role="alertdialog"],.dropdown,.emoji-menu[open],[role="menu"]',
      ),
    ].some(
      (element) =>
        !(
          profileOpeningOffset.value !== undefined &&
          element.matches(".profile-drawer")
        ) &&
        element.getClientRects().length > 0 &&
        getComputedStyle(element).visibility !== "hidden",
    ),
  navigated: async () => {
    await nextTick();
  },
});
// 公共资源按应用基路径加载，避免模板将其解析到 /src 目录。
const links = [
  { path: "/chats", label: "消息", icon: MessageCircle },
  { path: "/chats?panel=contacts", label: "联系人", icon: ContactRound },
  { path: "/settings/computer", label: "主机", icon: Monitor },
  { path: "/moments", label: "动态", icon: Sparkles },
];
const themes = BUILTIN_THEME_OPTIONS;
const activeSection = computed(() => route.path.split("/")[1]);
const showMeteors = computed(() =>
  ["/chats", "/settings/computer", "/settings/data", "/moments"].includes(
    route.path,
  ),
);
function isActiveLink(path: string) {
  if (path === "/settings/computer") return route.path === path;
  if (path === "/moments")
    return (
      activeSection.value === "moments" || activeSection.value === "personas"
    );
  if (path === "/chats?panel=contacts")
    return (
      (activeSection.value === "chats" && route.query.panel === "contacts") ||
      activeSection.value === "spaces"
    );
  if (path === "/chats")
    return activeSection.value === "chats" && route.query.panel !== "contacts";
  return activeSection.value === path.split("/")[1];
}
const inConversation = computed(
  () =>
    activeSection.value === "chats" &&
    (!!route.params.id || route.meta.chatWorkspace === true) &&
    !route.meta.conversationInfo,
);
const enteringConversation = ref(false);
watch(
  () => route.path,
  (_path, previousPath) => {
    enteringConversation.value =
      previousPath === "/chats" &&
      inConversation.value &&
      typeof route.params.id === "string" &&
      !route.meta.stickerPanel;
  },
);
const inPersonaDocument = computed(
  () =>
    route.path === "/settings/personas" &&
    (route.query.editor === "personality" || route.query.editor === "memory"),
);
const themeMedia = window.matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  applyAppTheme(store.settings, themeMedia.matches, standaloneRoute.value);
}
watch(
  [
    () => store.settings.theme,
    () => store.settings.customThemes,
    () => store.settings.activeCustomThemeId,
    themePreview,
  ],
  applyTheme,
  { immediate: true, deep: true },
);
watch(
  () => authState.user?.id,
  () => setThemePreview(null),
);
watch(() => route.path, applyTheme);
watch(
  () => store.settings.layoutSize,
  (size) => {
    document.documentElement.dataset.layoutSize = size;
  },
  { immediate: true },
);
async function selectTheme(theme: AppTheme) {
  try {
    await store.setSettings({ theme, activeCustomThemeId: "" });
    themeOpen.value = false;
  } catch (error) {
    store.notify(
      error instanceof Error ? error.message : "主题保存失败",
      "error",
    );
  }
}
async function selectCustomTheme(id: string) {
  try {
    await store.setSettings({ activeCustomThemeId: id });
    themeOpen.value = false;
  } catch (error) {
    store.notify(
      error instanceof Error ? error.message : "主题保存失败",
      "error",
    );
  }
}
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
// 实时分片留在聊天缓冲中，元数据节流刷新。
const refresh = () => {
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined;
    void store.refresh().catch(() => {});
  }, 450);
};
watch(() => chatRuntime.revision, refresh);
watch(
  () => Object.keys(chatRuntime.active).length,
  (count) => {
    if (!count && appActive && isNativeTaskPlatform())
      void retireLegacyTaskKeepalive(
        () => appActive && !Object.keys(chatRuntime.active).length,
      ).catch(() => {});
  },
);
watch(() => schedulerRuntime.revision, refresh);
watch(
  () => route.fullPath,
  () => {
    pageSwipe.routeChanged();
    themeOpen.value = false;
    profileOpen.value = false;
    if (profileCommand && route.fullPath !== profileCommand.target)
      profileCommand = undefined;
    if (
      componentMounted &&
      !standaloneRoute.value &&
      authState.status === "authenticated" &&
      consentAccepted.value &&
      !servicesStarted
    )
      void activateAuthenticatedApp();
  },
);
const updateOnline = () => {
  online.value = navigator.onLine;
};
const onVisibility = () => {
  if (document.hidden) pageSwipe.cancel();
  // Android 系统返回手势和 Home 都可能隐藏 WebView；不能把隐藏当成停止回复。
  // 保留网页版的显式偏好，旧安装版保存的 true 也不会再误取消原生聊天。
  if (
    document.hidden &&
    store.settings.cancelWhenHidden &&
    !(Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android")
  )
    cancelAll();
};
const closeTheme = (event: MouseEvent) => {
  if (!(event.target as Element).closest(".theme-control"))
    themeOpen.value = false;
};
const closeThemeOnEscape = (event: KeyboardEvent) => {
  if (event.key === "Escape") themeOpen.value = false;
};
const openProfile = () => {
  pageSwipe.cancel();
  profileOpen.value = true;
};
// 设置页发起的退出请求先确认，再由应用清理会话。
function requestLogout() {
  if (
    logoutConfirmation.value ||
    logoutInProgress ||
    authState.status !== "authenticated"
  )
    return;
  logoutSession = {
    userId: authState.user?.id,
    token: authState.accessToken,
  };
  logoutConfirmation.value = true;
}
function cancelLogout() {
  logoutConfirmation.value = false;
  logoutSession = undefined;
}
async function confirmLogout() {
  if (!logoutConfirmation.value || logoutInProgress) return;
  const session = logoutSession;
  cancelLogout();
  if (
    !componentMounted ||
    !session ||
    authState.status !== "authenticated" ||
    authState.user?.id !== session.userId ||
    authState.accessToken !== session.token
  )
    return;
  await logout();
}
watch(
  [
    () => authState.status,
    () => authState.user?.id,
    () => authState.accessToken,
  ],
  cancelLogout,
);
const closeProfile = () => {
  // 关闭也作废正在收尾的右滑，避免迟到的提交重新打开面板。
  pageSwipe.cancel();
  profileOpeningOffset.value = undefined;
  profileOpen.value = false;
};
let profileCommand:
  | { target: string; account: string | undefined; token: string | null }
  | undefined;
// Legacy personal links open the same drawer as the avatar and right swipe.
async function consumeProfileCommand() {
  if (
    !componentMounted ||
    !authReady.value ||
    !store.ready ||
    authState.status !== "authenticated" ||
    !consentAccepted.value ||
    route.path !== "/chats" ||
    route.query.profile !== "1"
  )
    return;
  const query = { ...route.query };
  delete query.profile;
  const destination = { path: route.path, query, hash: route.hash };
  const command = {
    target: router.resolve(destination).fullPath,
    account: authState.user?.id,
    token: authState.accessToken,
  };
  profileCommand = command;
  try {
    await router.replace(destination);
    if (
      profileCommand === command &&
      componentMounted &&
      route.fullPath === command.target &&
      authState.status === "authenticated" &&
      authState.user?.id === command.account &&
      authState.accessToken === command.token &&
      consentAccepted.value &&
      store.ready
    )
      openProfile();
  } finally {
    if (profileCommand === command) profileCommand = undefined;
  }
}
const cancelPageSwipe = () => {
  pageSwipe.cancel();
};
let stopScheduler: (() => void) | undefined;
let stopDailyMemory: (() => void) | undefined;
let stopProactive: ((clearNative?: boolean) => void) | undefined;
let stopIncomingMessages: (() => void) | undefined;
let stopMoments: ((clearNative?: boolean) => void) | undefined;
let stopBackgroundExecution: (() => void) | undefined;
let stopRouteNavigation: (() => void) | undefined;
let channel: BroadcastChannel | undefined;
let appActive = true;
let componentMounted = false;
function onboardingCanRestoreFocus() {
  return (
    componentMounted &&
    onboardingEligible.value &&
    onboardingOwner.value === authState.user?.id &&
    onboardingToken === authState.accessToken &&
    !otherVisibleDialog()
  );
}
function otherVisibleDialog() {
  const guidedStep = onboardingOpen.value
    ? document.querySelector<HTMLElement>(".onboarding-guide")?.dataset
        .onboardingStep
    : undefined;
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[role="dialog"],[role="alertdialog"]',
    ),
  ].some(
    (element) =>
      !element.closest('.onboarding-guide,[inert],[aria-hidden="true"]') &&
      !(
        guidedStep === "profile" &&
        element.hasAttribute("data-onboarding-profile")
      ) &&
      !(
        guidedStep &&
        element.querySelector(`[data-onboarding-editor="${guidedStep}"]`)
      ) &&
      element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility !== "hidden",
  );
}
async function offerOnboarding() {
  if (!componentMounted || onboardingOpening) return;
  if (!onboardingEligible.value) {
    onboardingOpen.value = false;
    onboardingPaused.value = false;
    return;
  }
  // Keep the current route, step and unsaved editor when a real modal takes focus.
  onboardingPaused.value = otherVisibleDialog();
  if (onboardingPaused.value) return;
  if (onboardingOpen.value) return;
  if (profileOpen.value || themeOpen.value || logoutConfirmation.value) return;
  const owner = authState.user!.id;
  const token = authState.accessToken;
  if (
    !onboardingRequested &&
    route.query.onboarding !== "1" &&
    hasSeenOnboarding(owner)
  )
    return;
  onboardingOpening = true;
  try {
    // Consume the link only when this account can actually see the guide.
    // Complete this navigation before mounting the guide's own first route.
    if (route.query.onboarding === "1") {
      onboardingRequested = true;
      const query = { ...route.query };
      delete query.onboarding;
      await router.replace({ path: route.path, query, hash: route.hash });
    }
    if (
      !componentMounted ||
      !onboardingEligible.value ||
      authState.user?.id !== owner ||
      authState.accessToken !== token ||
      otherVisibleDialog() ||
      profileOpen.value ||
      themeOpen.value ||
      logoutConfirmation.value
    )
      return;
    pageSwipe.cancel();
    onboardingOwner.value = owner;
    onboardingToken = token;
    onboardingOpen.value = true;
  } catch {
    // Preserve the request so the next route/readiness change can offer it.
    if (authState.user?.id === owner && authState.accessToken === token)
      onboardingRequested = true;
  } finally {
    onboardingOpening = false;
  }
}
function scheduleOnboarding() {
  clearTimeout(onboardingTimer);
  onboardingTimer = setTimeout(offerOnboarding, 80);
}
function requestOnboarding() {
  if (!onboardingEligible.value) return;
  onboardingRequested = true;
  closeProfile();
  themeOpen.value = false;
  scheduleOnboarding();
}
function authDestination(path: "/chats" | "/login" | "/legal/consent") {
  return route.query.onboarding === "1"
    ? { path, query: { onboarding: "1" } }
    : path;
}
// Keep the marker through authentication; offerOnboarding consumes it on display.
watch(
  [onboardingEligible, () => route.query.onboarding],
  ([eligible, requested]) => {
    if (!eligible || requested !== "1") return;
    requestOnboarding();
  },
  { immediate: true, flush: "post" },
);
function closeOnboarding(outcome: OnboardingOutcome) {
  if (onboardingCanRestoreFocus())
    finishOnboarding(onboardingOwner.value, outcome);
  onboardingRequested = false;
  onboardingOpen.value = false;
}
watch(
  [
    () => authState.status,
    () => authState.user?.id,
    () => authState.accessToken,
    consentAccepted,
    standaloneRoute,
  ],
  () => {
    onboardingOpen.value = false;
    onboardingRequested = false;
    scheduleOnboarding();
  },
  { flush: "sync" },
);
watch(
  [
    onboardingEligible,
    profileOpen,
    themeOpen,
    logoutConfirmation,
    () => onboardingState.revision,
  ],
  scheduleOnboarding,
  { flush: "post" },
);
let servicesStarted = false;
let activation: Promise<void> | undefined;
type AppSessionScope = {
  userId: string | undefined;
  token: string | null;
};
let activationScope: AppSessionScope | undefined;
let servicesScope: AppSessionScope | undefined;
let logoutInProgress = false;
let lifecycleEpoch = 0;

async function initializeWorkspace(
  reloadStore = false,
  isCurrent = () => appActive,
) {
  if (reloadStore || !store.ready) await store.init();
  else if (!store.storageError) await credentials.restore();
  if (!isCurrent()) return;
  if (!store.storageError && isNativeTaskPlatform()) {
    try {
      if ((await getNativeTaskStatus()).supported) {
        if (!isCurrent()) return;
        await retireLegacyTaskKeepalive(
          () => isCurrent() && !Object.keys(chatRuntime.active).length,
        );
        if (!isCurrent()) return;
        await syncNativeTasks();
        if (isCurrent()) await store.refresh();
      }
    } catch (cause) {
      schedulerRuntime.error =
        cause instanceof Error
          ? cause.message
          : "系统定时提醒未就绪，请前往任务页面授权。";
    }
    if (!isCurrent()) return;
  }
  if (!store.storageError && !stopScheduler) stopScheduler = startScheduler();
  if (!store.storageError && !stopDailyMemory)
    stopDailyMemory = startDailyMemoryService();
  if (!store.storageError && !stopBackgroundExecution)
    stopBackgroundExecution = installBackgroundExecution(async () => {
      await Promise.all([renewRuntimeJobs(), renewScheduleRuns()]);
      await Promise.all([scanDueTasks(), scanDailyMemories()]);
    });
}
function sameSession(left: AppSessionScope, right: AppSessionScope) {
  return left.userId === right.userId && left.token === right.token;
}
function startAuthenticatedServices(current: AppSessionScope) {
  if (servicesStarted || !appActive) return;
  servicesStarted = true;
  servicesScope = current;
  stopIncomingMessages = installIncomingMessageNotifications();
  if (!stopProactive && authState.user?.id && authState.accessToken) {
    try {
      stopProactive = startProactiveService(router);
    } catch {
      /* Account activation can finish after a stale sign-in was cancelled. */
    }
  }
  if (!stopMoments && authState.user?.id && authState.accessToken) {
    try {
      stopMoments = startMomentsService();
    } catch {
      /* The account may have changed while its local database was opening. */
    }
  }
  applyTheme();
  themeMedia.addEventListener("change", applyTheme);
  window.addEventListener("online", updateOnline);
  window.addEventListener("offline", updateOnline);
  window.addEventListener("stellatalk:changed", refresh);
  window.addEventListener("stellatalk:profile", openProfile);
  window.addEventListener("stellatalk:logout", requestLogout);
  window.addEventListener("resize", cancelPageSwipe);
  window.visualViewport?.addEventListener("resize", cancelPageSwipe);
  // Warm the adjacent tabs before the first gesture; previews share these modules.
  void Promise.all([
    import("./views/chat/ChatsView.vue"),
    import("./views/remote/DshHostsView.vue"),
    import("./views/moments/MomentsView.vue"),
  ]).catch(() => {});
  document.addEventListener("visibilitychange", onVisibility);
  document.addEventListener("click", closeTheme);
  document.addEventListener("keydown", closeThemeOnEscape);
  if ("BroadcastChannel" in window) {
    channel = new BroadcastChannel("stellatalk:changes");
    channel.onmessage = refresh;
  }
}

function activateAuthenticatedApp() {
  if (
    !componentMounted ||
    !consentAccepted.value ||
    authState.status !== "authenticated"
  )
    return Promise.resolve();
  const current = {
    userId: authState.user?.id,
    token: authState.accessToken,
  };
  if (activation && activationScope && sameSession(activationScope, current))
    return activation;
  appActive = true;
  const epoch = lifecycleEpoch;
  const { userId, token } = current;
  const isCurrent = () =>
    componentMounted &&
    appActive &&
    lifecycleEpoch === epoch &&
    authState.status === "authenticated" &&
    consentAccepted.value &&
    authState.user?.id === userId &&
    authState.accessToken === token;
  const pending = (async () => {
    // Clear the previous native registration before syncing tasks for another
    // account. Never drain the old account's outbox into the newly selected DB.
    await endingSession;
    if (!isCurrent()) return;
    if (nativeCleanupRequired) {
      await clearAccountNativeTasks();
      if (!isCurrent()) return;
    }
    authenticatedSession = current;
    await store.activateAccount(userId);
    if (!isCurrent()) return;
    await initializeWorkspace(false, isCurrent);
    if (!isCurrent()) return;
    await store.syncAccountProfile();
    if (!isCurrent()) return;
    startAuthenticatedServices(current);
  })()
    .catch((cause) => {
      if (isCurrent())
        store.notify(
          cause instanceof Error ? cause.message : "账号资料加载失败，请重试。",
          "error",
        );
    })
    .finally(() => {
      if (activation === pending) {
        activation = undefined;
        activationScope = undefined;
      }
    });
  activation = pending;
  activationScope = current;
  return activation;
}

function stopAuthenticatedServices() {
  // logout() stops these services before the status watcher fires; a second
  // pass would lock credentials and cancel generation twice for one logout.
  if (!appActive) return;
  lifecycleEpoch += 1;
  activation = undefined;
  activationScope = undefined;
  appActive = false;
  cancelAll();
  credentials.lock();
  servicesStarted = false;
  servicesScope = undefined;
  pageSwipe.cancel();
  stopScheduler?.();
  stopScheduler = undefined;
  stopDailyMemory?.();
  stopDailyMemory = undefined;
  stopProactive?.(true);
  stopProactive = undefined;
  stopIncomingMessages?.();
  stopIncomingMessages = undefined;
  stopMoments?.(true);
  stopMoments = undefined;
  stopBackgroundExecution?.();
  stopBackgroundExecution = undefined;
  channel?.close();
  channel = undefined;
}

let endingSession: Promise<void> | undefined;
let authenticatedSession: AppSessionScope | undefined;
let nativeCleanupRequired = false;

async function clearAccountNativeTasks() {
  nativeCleanupRequired = true;
  await clearNativeTasks();
  nativeCleanupRequired = false;
}

/** Import pending native results into this account before clearing its alarms. */
function endAccountSession(allowDrain = true): Promise<void> {
  if (endingSession) return endingSession;
  const session = authenticatedSession;
  authenticatedSession = undefined;
  endingSession = (async () => {
    // The initial anonymous boot must not consume results that belong to the
    // account the user is about to sign into.
    if (!session) return;
    if (isNativeTaskPlatform()) {
      if (allowDrain && activeAccountId() === session.userId) {
        try {
          // Only the still-selected account may import its pending results.
          await drainNativeTaskResults();
        } catch {
          // Best effort: logout must still clear local access below.
        }
      }
      try {
        await clearAccountNativeTasks();
      } catch {
        // Logout remains best effort, but the next activation must retry this
        // cleanup before its native sync can consume the previous outbox.
      }
    }
  })().finally(() => {
    endingSession = undefined;
  });
  return endingSession;
}

watch(
  [
    () => authState.status,
    () => authState.user?.id,
    () => authState.accessToken,
    () => consentAccepted.value,
  ],
  ([status, userId, token, accepted]) => {
    if (status === "authenticated") {
      const current = { userId, token };
      const previous = activationScope ?? servicesScope ?? authenticatedSession;
      if (previous && !sameSession(previous, current)) {
        stopAuthenticatedServices();
        // A direct authenticated A -> B transition can already have selected
        // B's IndexedDB through the workspace watcher. Discard A's native
        // outbox instead of importing it into that new account.
        void endAccountSession(previous.userId === current.userId);
      }
      if (accepted) {
        void activateAuthenticatedApp();
        if (
          authReady.value &&
          ["/login", "/legal/consent"].includes(route.path)
        )
          void router.replace(authDestination("/chats"));
      } else {
        if (servicesStarted || activation) stopAuthenticatedServices();
        // A credential login records the explicitly checked agreement after
        // its response resolves. Keep that form mounted until it completes.
        if (authReady.value && !standaloneRoute.value)
          void router.replace(authDestination("/legal/consent"));
      }
      return;
    }
    // An expired or revoked token can arrive at any time from a profile/API
    // request. Leave the workspace immediately instead of rendering stale data
    // as if the account were still signed in.
    if (!authReady.value) return;
    stopAuthenticatedServices();
    void endAccountSession();
    if (route.path !== "/login" && !route.meta.public)
      void router.replace(authDestination("/login"));
  },
);

async function logout() {
  if (logoutInProgress) return;
  logoutInProgress = true;
  stopAuthenticatedServices();
  await endAccountSession();
  try {
    await logoutAccount();
  } catch (cause) {
    store.notify(
      cause instanceof Error ? cause.message : "服务端会话尚未确认撤销。",
      "error",
    );
  } finally {
    themeOpen.value = false;
    profileOpen.value = false;
    await router.replace("/login");
    logoutInProgress = false;
  }
}

watch(
  [
    () => route.fullPath,
    authReady,
    () => store.ready,
    () => authState.accessToken,
  ],
  () => {
    void consumeProfileCommand();
  },
  { flush: "post" },
);
onMounted(async () => {
  componentMounted = true;
  window.addEventListener("stellatalk:onboarding", requestOnboarding);
  onboardingObserver = new MutationObserver((mutations) => {
    if (
      mutations.some(
        (mutation) =>
          !(mutation.target instanceof Element) ||
          !mutation.target.closest(".onboarding-guide"),
      )
    )
      scheduleOnboarding();
  });
  onboardingObserver.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "hidden", "inert", "aria-hidden"],
  });
  scheduleOnboarding();
  stopRouteNavigation = installRouteNavigation(router, () => mainContent.value);
  // The first lazy route may still be resolving when Vue mounts. Do not
  // mistake its temporary '/' location for a protected page and replace it.
  await router.isReady();
  if (!componentMounted) return;
  if (route.meta.public) {
    authReady.value = true;
    return;
  }
  const status = await initializeAuth();
  if (!componentMounted) return;
  authReady.value = true;
  if (status === "authenticated") {
    if (!consentAccepted.value) {
      if (!route.meta.public)
        await router.replace(authDestination("/legal/consent"));
      return;
    }
    await activateAuthenticatedApp();
    if (route.path === "/login")
      await router.replace(authDestination("/chats"));
  }
  if (!appActive) return;
  if (
    status !== "authenticated" &&
    route.path !== "/login" &&
    !route.meta.public
  )
    await router.replace(authDestination("/login"));
});
onUnmounted(() => {
  componentMounted = false;
  clearTimeout(onboardingTimer);
  onboardingObserver?.disconnect();
  window.removeEventListener("stellatalk:onboarding", requestOnboarding);
  stopRouteNavigation?.();
  cancelLogout();
  lifecycleEpoch += 1;
  appActive = false;
  pageSwipe.cancel();
  stopScheduler?.();
  stopDailyMemory?.();
  stopProactive?.();
  stopIncomingMessages?.();
  stopMoments?.();
  stopBackgroundExecution?.();
  channel?.close();
  clearTimeout(refreshTimer);
  themeMedia.removeEventListener("change", applyTheme);
  window.removeEventListener("online", updateOnline);
  window.removeEventListener("offline", updateOnline);
  window.removeEventListener("stellatalk:changed", refresh);
  window.removeEventListener("stellatalk:profile", openProfile);
  window.removeEventListener("stellatalk:logout", requestLogout);
  window.removeEventListener("resize", cancelPageSwipe);
  window.visualViewport?.removeEventListener("resize", cancelPageSwipe);
  document.removeEventListener("visibilitychange", onVisibility);
  document.removeEventListener("click", closeTheme);
  document.removeEventListener("keydown", closeThemeOnEscape);
});
</script>

<template>
  <RouterView v-if="standaloneRoute" />
  <main
    v-else-if="
      !authReady ||
      !route.matched.length ||
      (authState.status === 'authenticated' &&
        (!consentAccepted || !store.ready))
    "
    class="auth-bootstrap"
    role="status"
  >
    <LoaderCircle :size="22" />
    <span>正在连接账号服务…</span>
  </main>
  <RouterView v-else-if="authState.status !== 'authenticated'" />
  <div
    v-else
    class="app-shell"
    :class="{
      'in-chat': inConversation || !!route.meta.conversationInfo,
      'in-document-editor': inPersonaDocument,
    }"
    @pointerdown="pageSwipe.begin"
    @pointermove="pageSwipe.move"
    @pointerup="pageSwipe.finish"
    @pointercancel="pageSwipe.cancel"
    @lostpointercapture="pageSwipe.lostCapture"
    @click.capture="pageSwipe.guardClick"
  >
    <header class="desktop-titlebar">
      <RouterLink to="/chats" class="brand" aria-label="樱绊 聊天" title="樱绊">
        <img
          src="/favicon.png"
          alt=""
          width="22"
          height="22"
          aria-hidden="true"
        />
        <span>樱绊</span>
      </RouterLink>
      <button
        type="button"
        class="desktop-account"
        data-onboarding="profile"
        aria-label="个人资料"
        title="个人主页"
        @click="openProfile"
      >
        <strong>{{ store.settings.userName }}</strong>
        <span v-if="store.settings.userSignature" class="desktop-signature">{{
          store.settings.userSignature
        }}</span>
      </button>
      <span v-if="!online" class="desktop-offline"
        ><WifiOff :size="15" />离线</span
      >
    </header>
    <aside class="sidebar">
      <nav class="desktop-nav" aria-label="主导航">
        <RouterLink
          v-for="link in links"
          :key="link.path"
          :to="link.path"
          class="nav-link"
          :class="{ active: isActiveLink(link.path) }"
          :title="link.label"
          :aria-label="link.label"
          :data-onboarding="link.path === '/chats' ? 'chat' : undefined"
          :aria-current="isActiveLink(link.path) ? 'page' : undefined"
        >
          <component :is="link.icon" :size="22" /><span>{{ link.label }}</span>
        </RouterLink>
      </nav>
      <div class="sidebar-bottom">
        <button
          type="button"
          class="sidebar-profile"
          data-onboarding="profile"
          aria-label="个人主页"
          :title="store.settings.userName + ' · 个人资料'"
          @click="openProfile"
        >
          <UserAvatar
            :avatar="store.settings.userAvatar"
            :name="store.settings.userName"
            :size="34"
          />
          <i
            class="account-status"
            :class="{ offline: !online }"
            aria-hidden="true"
          ></i>
        </button>
        <div class="theme-control">
          <button
            class="nav-link theme-trigger"
            data-onboarding="theme"
            aria-label="切换主题"
            title="切换主题"
            :aria-expanded="themeOpen"
            @click="themeOpen = !themeOpen"
          >
            <Palette :size="21" /><span>主题</span>
          </button>
          <div
            v-if="themeOpen"
            class="theme-menu"
            role="group"
            aria-label="主题"
          >
            <button
              v-for="theme in themes"
              :key="theme.value"
              :aria-pressed="
                !store.settings.activeCustomThemeId &&
                store.settings.theme === theme.value
              "
              @click="selectTheme(theme.value)"
            >
              <i class="theme-dot" :data-preview="theme.value"></i
              >{{ theme.label }}
            </button>
            <button
              v-for="theme in store.settings.customThemes || []"
              :key="theme.id"
              :aria-pressed="store.settings.activeCustomThemeId === theme.id"
              @click="selectCustomTheme(theme.id)"
            >
              <i
                class="theme-dot"
                :style="{ background: theme.colors.accent }"
              ></i
              >{{ theme.name }}
            </button>
            <RouterLink
              class="theme-manage"
              to="/settings/data"
              @click="themeOpen = false"
              >自定义主题</RouterLink
            >
          </div>
        </div>
      </div>
    </aside>
    <div class="main-area">
      <div ref="swipeViewport" class="page-swipe-viewport">
        <div ref="swipeCurrent" class="page-swipe-current">
          <div v-if="!online" class="offline-notice" role="status">
            <WifiOff :size="14" />网络已断开
          </div>
          <div v-if="store.storageError" class="storage-error" role="alert">
            <strong>本地存储异常</strong><span>{{ store.storageError }}</span
            ><button class="btn small" @click="initializeWorkspace(true)">
              重试</button
            ><RouterLink to="/settings/data">数据恢复</RouterLink>
          </div>
          <main
            id="main-content"
            ref="mainContent"
            class="view-container"
            :class="{
              'is-conversation': inConversation,
              'is-document-editor': inPersonaDocument,
            }"
          >
            <div v-if="!store.ready" class="loading-state">
              <LoaderCircle :size="24" /><span>正在打开…</span>
            </div>
            <div v-else-if="inConversation" class="conversation-workspace">
              <ChatListPanel
                class="conversation-list"
                @new-chat="router.push('/chats?new=1')"
              />
              <div
                class="conversation-detail"
                :class="{ 'is-entering': enteringConversation }"
              >
                <RouterView />
              </div>
            </div>
            <RouterView v-else />
          </main>
          <AmbientBackdrop :meteors="showMeteors" />
        </div>
        <div
          ref="swipeNeighbor"
          v-show="previewPath"
          class="page-swipe-neighbor"
          aria-hidden="true"
          inert
        >
          <MobilePagePreview
            v-if="previewPath"
            :key="previewPath"
            :path="previewPath"
          />
        </div>
      </div>
    </div>
    <nav v-show="!inPersonaDocument" class="bottom-nav" aria-label="移动端导航">
      <RouterLink
        v-for="link in links"
        :key="link.path"
        :to="link.path"
        :class="{ active: isActiveLink(link.path) }"
        :aria-current="isActiveLink(link.path) ? 'page' : undefined"
        :data-onboarding="link.path === '/chats' ? 'chat' : undefined"
        ><span class="bottom-nav-icon"
          ><component :is="link.icon" :size="21" /><i
            v-if="link.path === '/moments' && momentsState.unreadCount"
            class="moment-unread-dot"
            aria-label="有未读动态"
          ></i></span
        ><span>{{ link.label }}</span></RouterLink
      >
    </nav>
    <ProfileDrawer
      v-if="profileOpen"
      :opening-offset="profileOpeningOffset"
      :suspended="logoutConfirmation"
      :guided="onboardingOpen"
      @close="closeProfile"
    />
    <AppDialog
      v-if="logoutConfirmation"
      title="退出登录"
      :z-index="2000"
      @close="cancelLogout"
    >
      <p>
        确定要退出当前账号吗？退出后需要重新登录，聊天记录和本机设置会保留。
      </p>
      <template #footer>
        <button class="btn secondary" type="button" @click="cancelLogout">
          取消
        </button>
        <button class="btn primary" type="button" @click="confirmLogout">
          退出登录
        </button>
      </template>
    </AppDialog>
    <SharedMediaInbox v-if="store.ready && !store.storageError" />
    <Transition name="toast"
      ><div
        v-if="store.toast.message"
        class="app-toast"
        :class="store.toast.type"
        role="status"
      >
        {{ store.toast.message }}
      </div></Transition
    >
  </div>
  <!-- Check immediately instead of waiting for the account bootstrap fetch. -->
  <AnnouncementNotice
    :paused="onboardingOpen"
    v-if="
      authReady &&
      !standaloneRoute &&
      consentAccepted &&
      authState.status === 'authenticated'
    "
  />
  <AppUpdatePrompt />
  <OnboardingGuide
    v-if="onboardingOpen && onboardingEligible"
    :key="onboardingOwner"
    :restore-focus="onboardingCanRestoreFocus"
    :suspended="onboardingPaused"
    @profile="(open) => (open ? openProfile() : closeProfile())"
    @finish="closeOnboarding"
  />
</template>

<style scoped>
@media (max-width: 760px) {
  .in-document-editor .main-area {
    padding-bottom: 0;
  }
  .is-document-editor {
    overflow: hidden;
  }
  :global(html[data-keyboard="open"] .bottom-nav) {
    display: none;
  }
  :global(html[data-keyboard="open"] .main-area) {
    padding-bottom: 0;
  }
}
</style>
