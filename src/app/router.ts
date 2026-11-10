import { Capacitor } from "@capacitor/core";
import {
  createRouter,
  createWebHashHistory,
  createWebHistory,
} from "vue-router";
import { initializeAuth } from "../core/auth/session";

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
      ],
    },
    {
      path: "/spaces",
      component: () => import("../views/spaces/SpacesView.vue"),
      meta: { title: "群聊" },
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
      meta: { title: "工具服务" },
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
  const status = await initializeAuth();
  if (to.path === "/login" && status === "authenticated")
    return { path: "/chats", replace: true };
  if (to.path !== "/login" && status !== "authenticated")
    return { path: "/login", replace: true };
});

router.afterEach((to) => {
  document.title = `${String(to.meta.title || "T-link")} · T-link`;
});
