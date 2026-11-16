import { createRouter, createWebHashHistory } from "vue-router";

export const adminRouter = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/", redirect: "/dashboard" },
    {
      path: "/dashboard",
      component: () => import("./views/DashboardView.vue"),
      meta: { title: "仪表盘" },
    },
    {
      path: "/users",
      component: () => import("./views/UsersView.vue"),
      meta: { title: "用户" },
    },
    {
      path: "/announcements",
      component: () => import("./views/AnnouncementsView.vue"),
      meta: { title: "公告" },
    },
    {
      path: "/feedback",
      component: () => import("./views/FeedbackView.vue"),
      meta: { title: "反馈" },
    },
    {
      path: "/media",
      component: () => import("./views/MediaView.vue"),
      meta: { title: "素材" },
    },
    {
      path: "/system",
      component: () => import("./views/SystemView.vue"),
      meta: { title: "系统" },
    },
    { path: "/:pathMatch(.*)*", redirect: "/dashboard" },
  ],
  scrollBehavior: () => ({ top: 0 }),
});
adminRouter.afterEach((to) => {
  document.title = `${String(to.meta.title || "管理后台")} · 樱绊 管理后台`;
});
