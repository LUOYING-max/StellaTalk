import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DOMWrapper,
  flushPromises,
  mount,
  type VueWrapper,
} from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import AnnouncementsView from "../src/views/announcements/AnnouncementsView.vue";
import AnnouncementNotice from "../src/components/AnnouncementNotice.vue";
import { authState } from "../src/core/auth/session";
import {
  announcementState,
  resetAnnouncements,
  type Announcement,
  type AnnouncementPage,
} from "../src/core/announcements";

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
const notice: Announcement = {
  id: "notice-1",
  title: "正式版安装说明",
  content: "先备份聊天记录。\n再安装正式版本。",
  level: "important",
  actionLabel: "前往官网",
  actionUrl: "https://app.example.org/",
  publishedAt: "2026-11-12T13:00:00Z",
  readAt: null,
};
function page(read = false): AnnouncementPage {
  return {
    items: [{ ...notice, readAt: read ? "2026-11-12T14:00:00Z" : null }],
    total: 1,
    page: 0,
    size: 20,
    totalPages: 1,
    unreadCount: read ? 0 : 1,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
let wrapper: VueWrapper | undefined;
async function mounted(
  path = "/announcements/notice-1",
  component = AnnouncementsView,
) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: ["/chats", "/announcements", "/announcements/:id"].map((route) => ({
      path: route,
      component: { template: "<div/>" },
    })),
  });
  await router.push(path);
  await router.isReady();
  wrapper = mount(component, { global: { plugins: [router] } });
  await flushPromises();
  return { view: wrapper, router };
}
function button(view: VueWrapper, text: string) {
  const found = view.findAll("button").find((item) => item.text() === text);
  if (!found) throw new Error(`Button not found: ${text}`);
  return found;
}
function posts() {
  return api.request.mock.calls.filter((call) => call[1]?.method === "POST");
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  Object.assign(authState, {
    status: "authenticated",
    user: { id: "account-a" },
    accessToken: "token-a",
  });
  resetAnnouncements("account-a");
  let read = false;
  api.request.mockImplementation(
    async (path: string, options?: RequestInit) => {
      if (options?.method === "POST") {
        read = true;
        return { data: undefined };
      }
      if (path.startsWith("/announcements?")) return { data: page(read) };
      return { data: { ...notice } };
    },
  );
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  resetAnnouncements();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("软件公告阅读", () => {
  it("详情读取得到正文后才发已读请求，保存成功更新未读数", async () => {
    const detail = deferred<{ data: Announcement }>();
    api.request.mockReturnValueOnce(detail.promise);
    const { view } = await mounted();
    expect(view.text()).toContain("正在读取公告");
    expect(posts()).toHaveLength(0);
    detail.resolve({ data: { ...notice } });
    await flushPromises();
    expect(view.get(".announcement-content").text()).toContain(
      "先备份聊天记录",
    );
    expect(posts()).toHaveLength(1);
    expect(announcementState.unreadCount).toBe(0);
  });

  it("已读保存失败展示重试，成功前仍保留未读", async () => {
    Object.assign(announcementState, {
      items: [{ ...notice }],
      unreadCount: 1,
    });
    let failed = false;
    api.request.mockImplementation(
      async (path: string, options?: RequestInit) => {
        if (options?.method === "POST") {
          if (!failed) {
            failed = true;
            throw new Error("离线");
          }
          return { data: undefined };
        }
        if (path.startsWith("/announcements?")) return { data: page(true) };
        return { data: { ...notice } };
      },
    );
    const { view } = await mounted();
    expect(view.get('[role="alert"]').text()).toContain("已读状态未保存");
    expect(announcementState.unreadCount).toBe(1);
    await button(view, "重试保存").trigger("click");
    await flushPromises();
    expect(posts()).toHaveLength(2);
    expect(announcementState.unreadCount).toBe(0);
    expect(view.find('[role="alert"]').exists()).toBe(false);
  });

  it("公告被撤下时显示错误和重试，不误发已读或展示旧正文", async () => {
    api.request.mockRejectedValueOnce(new Error("公告已撤下或不存在。"));
    const { view } = await mounted();
    expect(view.get('[role="alert"]').text()).toContain("公告已撤下");
    expect(view.find(".announcement-content").exists()).toBe(false);
    expect(posts()).toHaveLength(0);
    await button(view, "重试").trigger("click");
    await flushPromises();
    expect(view.get(".announcement-content").text()).toContain(
      "先备份聊天记录",
    );
    expect(posts()).toHaveLength(1);
  });

  it("公告已更新的409提示刷新，读完新版才回传新版本并清除未读", async () => {
    Object.assign(announcementState, {
      items: [{ ...notice, publicationVersion: 2 }],
      unreadCount: 1,
    });
    const latestAck = deferred<{ data: undefined }>();
    let loads = 0;
    api.request.mockImplementation((path: string, options?: RequestInit) => {
      if (options?.method === "POST") {
        const body = JSON.parse(String(options.body)) as {
          publicationVersion: number;
        };
        if (body.publicationVersion === 1)
          return Promise.reject(
            Object.assign(new Error("公告已更新，请刷新。"), {
              status: 409,
              code: "ANNOUNCEMENT_UPDATED",
            }),
          );
        return latestAck.promise;
      }
      if (path.startsWith("/announcements?"))
        return Promise.resolve({
          data: {
            ...page(true),
            items: [
              {
                ...notice,
                publicationVersion: 2,
                readAt: "2026-11-12T14:00:00Z",
              },
            ],
          },
        });
      loads += 1;
      return Promise.resolve({
        data: {
          ...notice,
          title: loads === 1 ? "旧版说明" : "新版说明",
          publicationVersion: loads === 1 ? 1 : 2,
        },
      });
    });
    const { view } = await mounted();
    expect(posts()).toHaveLength(1);
    expect(JSON.parse(String(posts()[0]![1].body))).toEqual({
      publicationVersion: 1,
    });
    expect(view.get('[role="alert"]').text()).toContain(
      "公告已更新，请刷新并阅读最新内容。",
    );
    expect(announcementState.unreadCount).toBe(1);
    expect(announcementState.items[0]!.readAt).toBeNull();
    await button(view, "刷新").trigger("click");
    await flushPromises();
    expect(view.text()).toContain("新版说明");
    expect(view.text()).not.toContain("旧版说明");
    expect(posts()).toHaveLength(2);
    expect(JSON.parse(String(posts()[1]![1].body))).toEqual({
      publicationVersion: 2,
    });
    expect(announcementState.unreadCount).toBe(1);
    latestAck.resolve({ data: undefined });
    await flushPromises();
    expect(announcementState.unreadCount).toBe(0);
    expect(view.find('[role="alert"]').exists()).toBe(false);
  });

  it("换账号取消旧详情，即使旧请求随后返回也不能显示或标读", async () => {
    const old = deferred<{ data: Announcement }>();
    api.request.mockReturnValueOnce(old.promise);
    const { view } = await mounted();
    const oldSignal = api.request.mock.calls[0]![1].signal as AbortSignal;
    api.request.mockImplementation(async (path: string) =>
      path.startsWith("/announcements?")
        ? { data: page(true) }
        : {
            data: {
              ...notice,
              title: "新账号公告",
              readAt: "2026-11-12T14:00:00Z",
            },
          },
    );
    Object.assign(authState, {
      user: { id: "account-b" },
      accessToken: "token-b",
    });
    await flushPromises();
    expect(oldSignal.aborted).toBe(true);
    expect(view.text()).toContain("新账号公告");
    old.resolve({ data: { ...notice, title: "旧账号不应显示" } });
    await flushPromises();
    expect(view.text()).not.toContain("旧账号不应显示");
    expect(posts()).toHaveLength(0);
  });

  it("正文渲染为纯文本，危险按钮链接不出现在页面", async () => {
    api.request.mockResolvedValueOnce({
      data: {
        ...notice,
        title: "<script>alert(1)</script>",
        content: '<img src=x onerror="alert(1)">\n第二行',
        actionUrl: "javascript:alert(1)",
        readAt: "2026-11-12T14:00:00Z",
      },
    });
    const { view } = await mounted();
    expect(view.get(".announcement-content").text()).toContain(
      '<img src=x onerror="alert(1)">',
    );
    expect(view.find("img").exists()).toBe(false);
    expect(view.find("script").exists()).toBe(false);
    expect(view.find(".announcement-action").exists()).toBe(false);
  });

  it("安全官网下载按钮以独立窗口打开且不传递来源", async () => {
    const { view } = await mounted();
    const link = view.get(".announcement-action");
    expect(link.attributes("href")).toBe("https://app.example.org/");
    expect(link.attributes("target")).toBe("_blank");
    expect(link.attributes("rel")).toBe("noopener noreferrer");
  });

  it("离开详情后晚到的旧请求不会替换新公告", async () => {
    const old = deferred<{ data: Announcement }>();
    api.request.mockReturnValueOnce(old.promise);
    const { view, router } = await mounted();
    api.request.mockResolvedValueOnce({
      data: {
        ...notice,
        id: "notice-2",
        title: "第二条公告",
        readAt: "2026-11-12T14:00:00Z",
      },
    });
    await router.push("/announcements/notice-2");
    await flushPromises();
    old.resolve({ data: { ...notice, title: "过时公告" } });
    await flushPromises();
    expect(view.text()).toContain("第二条公告");
    expect(view.text()).not.toContain("过时公告");
    expect(posts()).toHaveLength(0);
  });
});

describe("未读公告提示", () => {
  it("已读常驻赞助公告每天仅弹一次，重新打开不重复，第二天恢复提醒", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2070, 0, 1, 10));
    Object.assign(authState, { user: { id: "daily-cycle" } });
    api.request.mockResolvedValue({
      data: {
        ...page(true),
        items: [],
        unreadCount: 0,
        dailyAnnouncement: {
          ...notice,
          dailyReminder: true,
          sponsorship: true,
          readAt: "2070-01-01T00:00:00Z",
        },
      },
    });
    await mounted("/chats", AnnouncementNotice);
    const dialog = () => document.querySelector('[role="dialog"]');
    expect(dialog()?.textContent).toContain(notice.title);
    expect(dialog()?.querySelector(".sponsorship-code img")).toBeNull();
    await new DOMWrapper(dialog()!)
      .findAll("button")
      .find((item) => item.text() === "今天不再提醒")!
      .trigger("click");
    expect(dialog()).toBeNull();
    wrapper!.unmount();
    wrapper = undefined;
    await mounted("/chats", AnnouncementNotice);
    expect(dialog()).toBeNull();
    vi.setSystemTime(new Date(2070, 0, 2, 10));
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();
    expect(dialog()?.textContent).toContain(notice.title);
    announcementState.dailyAnnouncement = null;
    await flushPromises();
    expect(dialog()).toBeNull();
  });

  it("引导期间不提前消耗当天提醒，结束引导后才弹出", async () => {
    Object.assign(authState, { user: { id: "daily-paused" } });
    const pending = deferred<{ data: AnnouncementPage }>();
    api.request.mockReturnValueOnce(pending.promise);
    const { view } = await mounted("/chats", AnnouncementNotice);
    await view.setProps({ paused: true });
    pending.resolve({
      data: {
        ...page(true),
        dailyAnnouncement: { ...notice, dailyReminder: true },
      },
    });
    await flushPromises();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await view.setProps({ paused: false });
    await flushPromises();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      notice.title,
    );
  });

  it("稍后阅读仅关闭提示，不清除未读，重新发布同一公告会再提醒", async () => {
    const { view } = await mounted("/chats", AnnouncementNotice);
    expect(view.text()).toContain("1 条未读");
    await view.get('button[aria-label="稍后阅读公告"]').trigger("click");
    expect(view.find(".announcement-notice").exists()).toBe(false);
    expect(announcementState.unreadCount).toBe(1);
    expect(posts()).toHaveLength(0);
    announcementState.items = [
      { ...notice, publishedAt: "2026-11-12T15:00:00Z" },
    ];
    await flushPromises();
    expect(view.find(".announcement-notice").exists()).toBe(true);
  });

  it("公告页内隐藏浮动提示，退出页面后保留未读入口", async () => {
    const { view, router } = await mounted(
      "/announcements",
      AnnouncementNotice,
    );
    expect(view.find(".announcement-notice").exists()).toBe(false);
    await router.push("/chats");
    await flushPromises();
    expect(view.find(".announcement-notice").exists()).toBe(true);
    expect(posts()).toHaveLength(0);
  });
});
