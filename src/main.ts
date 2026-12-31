import { createApp } from "vue";
import { createPinia } from "pinia";
import "element-plus/theme-chalk/el-message-box.css";
import "element-plus/theme-chalk/el-overlay.css";
import "./app/theme.css";
import { router } from "./app/router";
import { installAndroidBackNavigation } from "./core/platform/navigation";
import { installKeyboardViewport } from "./core/platform/viewport";
import { installControlDragGuard } from "./core/platform/control-drag";
import { installTaskNotificationNavigation } from "./core/platform/notifications";
import App from "./App.vue";
import { useWorkspaceStore } from "./stores/workspace";

const app = createApp(App).use(createPinia()).use(router);
const stopControlDrag = installControlDragGuard();
app.onUnmount(stopControlDrag);
import.meta.hot?.dispose(stopControlDrag);
const stopAndroidNavigation = installAndroidBackNavigation(router, (message) =>
  useWorkspaceStore().notify(message),
);
app.onUnmount(stopAndroidNavigation);
import.meta.hot?.dispose(stopAndroidNavigation);
const stopKeyboardViewport = installKeyboardViewport();
const stopTaskNotifications = installTaskNotificationNavigation(router);
app.onUnmount(stopKeyboardViewport);
app.onUnmount(stopTaskNotifications);
import.meta.hot?.dispose(stopKeyboardViewport);
import.meta.hot?.dispose(stopTaskNotifications);
app.mount("#app");
