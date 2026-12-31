import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import FeedbackCard from "../src/components/FeedbackCard.vue";
import { authState } from "../src/core/auth/session";
import { resetFeedback } from "../src/core/feedback";

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../src/core/auth/session", async () => {
  const { reactive } = await import("vue");
  return {
    authState: reactive({
      status: "authenticated",
      user: { id: "account-a" },
      accessToken: "token-a",
    }),
    authenticatedAccountRequest: api.request,
  };
});
let wrapper: VueWrapper | undefined;

async function mounted() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/settings/data", component: { template: "<div />" } },
      { path: "/chats/official-feedback", component: { template: "<div />" } },
    ],
  });
  await router.push("/settings/data");
  wrapper = mount(FeedbackCard, { global: { plugins: [router] } });
  await flushPromises();
  return { view: wrapper, router };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  Object.assign(authState, {
    status: "authenticated",
    user: { id: "account-a" },
    accessToken: "token-a",
  });
  resetFeedback();
  api.request.mockResolvedValue({
    data: {
      items: [],
      total: 0,
      page: 0,
      size: 20,
      totalPages: 0,
      unreadCount: 1,
    },
  });
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  resetFeedback();
  vi.restoreAllMocks();
});

describe("联系官方卡片", () => {
  it("整张卡片为原生按钮，展示未读并点击进入独立会话", async () => {
    const { view, router } = await mounted();
    const card = view.get("button.feedback-card");
    expect(card.attributes("type")).toBe("button");
    expect(card.findAll("button")).toHaveLength(0);
    expect(card.text()).toContain("问题、建议和想说的话，都可以告诉我们。");
    expect(card.get('[aria-label="1 条未读回复"]').text()).toBe("1");
    await card.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/chats/official-feedback");
  });

  it("未登录时禁用点击且不跳转", async () => {
    Object.assign(authState, {
      status: "anonymous",
      user: null,
      accessToken: null,
    });
    const { view, router } = await mounted();
    const card = view.get("button.feedback-card");
    expect(card.attributes("disabled")).toBeDefined();
    await card.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/settings/data");
  });
});
