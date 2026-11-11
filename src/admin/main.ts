import { createApp } from "vue";
import { adminRouter } from "./router";
import AdminApp from "./App.vue";
import { installControlDragGuard } from "../core/platform/control-drag";
import "./admin.css";

const app = createApp(AdminApp).use(adminRouter);
const stopControlDrag = installControlDragGuard();
app.onUnmount(stopControlDrag);
import.meta.hot?.dispose(stopControlDrag);
app.mount("#admin-root");
