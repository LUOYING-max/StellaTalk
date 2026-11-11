import { createApp } from "vue";
import { adminRouter } from "./router";
import AdminApp from "./App.vue";
import "./admin.css";

createApp(AdminApp).use(adminRouter).mount("#admin-root");
