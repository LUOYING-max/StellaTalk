import { Capacitor } from "@capacitor/core";
import {
  createRouter,
  createWebHashHistory,
  createWebHistory,
} from "vue-router";
import { authState, initializeAuth } from "../core/auth/session";
import { hasLegalConsent } from "../core/legal/consent";

// Old shared links used #/ paths; rewrite them before the history is captured.
if (
  !Capacitor.isNativePlatform() &&
  typeof window !== "undefined" &&
  window.location.hash.startsWith("#/")
)
  window.history.replaceState(null, "", window.location.hash.slice(1));

// The Android WebView keeps hash routing; web and desktop use clean history URLs.
const history = Capacitor.isNativePlatform()
  ? createWebHashHistory()
  : createWebHistory();

export const router = createRouter({
  history,
  routes: [
    { path: "/", redirect: "/login" },
    {
      path: "/login",
      name: "login",
      component: () => import("../views/auth/AuthView.vue"),
      meta: { title: "登录", guestOnly: true },
    },
    {
      path: "/legal/terms",
      name: "legal-terms",
      component: () => import("../views/legal/LegalDocumentView.vue"),
      meta: { title: "用户协议", public: true, legalDocument: "terms" },
    },
    {
      path: "/legal/privacy",
      name: "legal-privacy",
      component: () => import("../views/legal/LegalDocumentView.vue"),
      meta: { title: "隐私政策", public: true, legalDocument: "privacy" },
    },
    {
      path: "/legal/consent",
      name: "legal-consent",
      component: () => import("../views/legal/LegalConsentView.vue"),
      meta: { title: "协议确认" },
    },
    {
      path: "/chats",
      component: () => import("../views/chat/ChatsView.vue"),
      meta: { title: "聊天" },
    },
    {
      path: "/chats/:id/info",
      name: "conversation-info",
      component: () => import("../views/chat/ConversationInfoView.vue"),
      meta: { title: "聊天信息", conversationInfo: true },
    },
    {
      path: "/chats/official-feedback",
      name: "official-feedback",
      component: () => import("../views/feedback/OfficialFeedbackView.vue"),
      meta: { title: "联系官方", chatWorkspace: true },
    },
    {
      path: "/chats/:id",
      component: () => import("../views/chat/ConversationView.vue"),
      meta: { title: "对话" },
      children: [
        {
          path: "stickers/system",
          name: "chat-stickers-system",
          component: () =>
            import("../views/chat/stickers/SystemStickersView.vue"),
          meta: { title: "系统表情", stickerPanel: "system" },
        },
        {
          path: "stickers/mine",
          name: "chat-stickers-mine",
          component: () => import("../views/chat/stickers/MyStickersView.vue"),
          meta: { title: "我的表情", stickerPanel: "mine" },
        },
        {
          path: "stickers/packs",
          name: "chat-stickers-packs",
          component: () =>
            import("../views/chat/stickers/StickerPacksView.vue"),
          meta: { title: "表情包库", stickerPanel: "packs" },
        },
      ],
    },
    {
      path: "/spaces",
      component: () => import("../views/spaces/SpacesView.vue"),
      meta: { title: "群聊" },
    },
    {
      path: "/moments/:id?",
      component: () => import("../views/moments/MomentsView.vue"),
      meta: { title: "动态", ownHeader: true },
    },
    {
      path: "/personas/:id",
      component: () => import("../views/moments/PersonaProfileView.vue"),
      meta: { title: "伙伴主页", ownHeader: true },
    },
    {
      path: "/profile",
      redirect: { path: "/chats", query: { profile: "1" } },
    },
    {
      path: "/spaces/:id/edit",
      component: () => import("../views/spaces/SpaceEditView.vue"),
      meta: { title: "编辑群聊" },
    },
    {
      path: "/tasks",
      component: () => import("../views/schedules/TasksView.vue"),
      meta: { title: "定时任务" },
    },
    {
      path: "/proactive",
      component: () => import("../views/proactive/ProactiveView.vue"),
      meta: { title: "摇骰子 · 主动来信" },
    },
    {
      path: "/tasks/:id/edit",
      component: () => import("../views/schedules/TaskEditView.vue"),
      meta: { title: "编辑任务" },
    },
    {
      path: "/announcements/:id?",
      component: () => import("../views/announcements/AnnouncementsView.vue"),
      meta: { title: "系统公告" },
    },
    { path: "/settings", redirect: "/settings/connections" },
    {
      path: "/settings/computer",
      component: () => import("../views/remote/DshHostsView.vue"),
      meta: { title: "远程主机" },
    },
    {
      path: "/settings/connections",
      component: () => import("../views/connections/ConnectionsView.vue"),
      meta: { title: "连接管理" },
    },
    {
      path: "/settings/personas",
      component: () => import("../views/personas/PersonasView.vue"),
      meta: { title: "AI 伙伴" },
    },
    {
      path: "/settings/agent-tools",
      component: () => import("../views/settings/AgentToolsView.vue"),
      meta: { title: "MCP 商店" },
    },
    // 开源版不注册会员和支付页面。
    {
      path: "/settings/about",
      component: () => import("../views/settings/AboutView.vue"),
      meta: { title: "关于樱绊" },
    },
    {
      path: "/settings/data",
      component: () => import("../views/settings/DataView.vue"),
      meta: { title: "数据与偏好" },
    },
    { path: "/:pathMatch(.*)*", redirect: "/chats" },
  ],
  scrollBehavior: () => ({ top: 0 }),
});
router.beforeEach(async (to) => {
  // Reading the full agreements must work without a session or account API.
  if (to.meta.public) return;
  const status = await initializeAuth();
  const onboarding =
    to.query.onboarding === "1" ? { query: { onboarding: "1" } } : {};
  if (to.path === "/login" && status === "authenticated")
    return {
      path: hasLegalConsent(authState.user?.id) ? "/chats" : "/legal/consent",
      ...onboarding,
      replace: true,
    };
  if (to.path !== "/login" && status !== "authenticated")
    return { path: "/login", ...onboarding, replace: true };
  if (
    status === "authenticated" &&
    to.path !== "/legal/consent" &&
    !hasLegalConsent(authState.user?.id)
  )
    return { path: "/legal/consent", ...onboarding, replace: true };
});

router.afterEach((to) => {
  document.title = `${String(to.meta.title || "樱绊")} · 樱绊`;
});
