import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createMemoryHistory, createRouter, type Router } from "vue-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminApp from "../src/admin/App.vue";

const session = vi.hoisted(() => ({
  status: "authenticated",
  identity: { role: "admin", displayName: "测试管理员", username: "tester" },
  error: "",
}));
vi.mock("../src/admin/session", () => ({
  adminSession: session,
  initializeAdmin: vi.fn(),
  loginAdmin: vi.fn(),
  logoutAdmin: vi.fn(),
  expireAdminIfNeeded: vi.fn(),
  adminReturnPath: () => "/",
}));
vi.mock("../src/admin/device-storage", () => ({ isPersistentAdminApp: false }));
let wrapper: VueWrapper | undefined;
let router: Router;
async function mounted(role = "admin", path = "/media") {
  session.identity.role = role;
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      "dashboard",
      "users",
      "announcements",
      "feedback",
      "media",
      "catalog",
      "tutorials",
      "system",
    ].map((name) => ({
      path: `/${name}`,
      component: { template: "<div>测试页面</div>" },
    })),
  });
  await router.push(path);
  await router.isReady();
  wrapper = mount(AdminApp, {
    global: {
      plugins: [router],
      stubs: {
        AdminDialog: {
          props: ["title"],
          emits: ["close"],
          template:
            '<section class="test-dialog"><h2>{{title}}</h2><slot/><button @click="$emit(\'close\')">关闭</button></section>',
        },
      },
    },
  });
  await flushPromises();
  return wrapper;
}
beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

describe("后台移动导航", () => {
  it("底栏固定四个常用页面和更多，其余入口按管理员角色展示", async () => {
    const view = await mounted();
    expect(view.findAll(".admin-bottom-nav > *")).toHaveLength(5);
    expect(view.findAll(".admin-nav-link")).toHaveLength(8);
    await view.get("button[aria-label='更多管理功能']").trigger("click");
    expect(view.get(".admin-more-grid").text()).toContain("内容");
    expect(view.get(".admin-more-grid").text()).toContain("公告");
    expect(view.get(".admin-more-grid").text()).not.toContain("订阅");
    await view.get(".admin-more-link[href='/catalog']").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/catalog");
    expect(view.find(".test-dialog").exists()).toBe(false);
    expect(view.get("button[aria-label='更多管理功能']").classes()).toContain(
      "active",
    );
  });
  it("超级管理员也不显示订阅入口", async () => {
    const view = await mounted("super_admin", "/dashboard");
    await view.get("button[aria-label='更多管理功能']").trigger("click");
    expect(view.get(".admin-more-grid").text()).not.toContain("订阅");
    await router.push("/users");
    await flushPromises();
    expect(view.find(".test-dialog").exists()).toBe(false);
    expect(view.get(".admin-shell").classes()).toContain("admin-shell-manage");
  });
});
