import { createRouter, createWebHashHistory } from "vue-router";
export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/", redirect: "/chats" },
    {
      path: "/chats",
      component: () => import("../views/chat/ChatsView.vue"),
      meta: { title: "聊天" },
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
      path: "/tasks/:id/edit",
      component: () => import("../views/schedules/TaskEditView.vue"),
      meta: { title: "编辑任务" },
    },
    { path: "/settings", redirect: "/settings/connections" },
    {
      path: "/settings/computer",
      component: () => import("../views/bridge/ComputerBridgeView.vue"),
      meta: { title: "电脑桥接" },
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
      path: "/settings/data",
      component: () => import("../views/settings/DataView.vue"),
      meta: { title: "数据与偏好" },
    },
    { path: "/:pathMatch(.*)*", redirect: "/chats" },
  ],
  scrollBehavior: () => ({ top: 0 }),
});
router.afterEach((to) => {
  document.title = `${String(to.meta.title || "星语庭")} · StellaTalk`;
});
