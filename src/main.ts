import { createApp } from "vue";
import { createPinia } from "pinia";
import "element-plus/theme-chalk/el-message-box.css";
import "element-plus/theme-chalk/el-overlay.css";
import "./app/theme.css";
import { router } from "./app/router";
import App from "./App.vue";

createApp(App).use(createPinia()).use(router).mount("#app");
