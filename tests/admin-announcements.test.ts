import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import AnnouncementsView from "../src/admin/views/AnnouncementsView.vue";
import type {
  AdminAnnouncement,
  AdminAnnouncementsPage,
} from "../src/admin/types";

const api = vi.hoisted(() => ({
  announcements: vi.fn(),
  createAnnouncement: vi.fn(),
  updateAnnouncement: vi.fn(),
  publishAnnouncement: vi.fn(),
  withdrawAnnouncement: vi.fn(),
}));
vi.mock("../src/admin/api", () => ({ adminApi: api }));
const session = vi.hoisted(() => ({ identity: { role: "super_admin" } }));
vi.mock("../src/admin/session", () => ({ adminSession: session }));

const draft: AdminAnnouncement = {
  id: "notice-1",
  title: "正式版本",
  content: "请先备份聊天记录。\n再安装正式版本。",
  level: "important",
  actionLabel: "前往官网",
  actionUrl: "https://app.example.org/",
  published: false,
  publishedAt: null,
  createdAt: "2026-11-12T12:00:00Z",
  updatedAt: "2026-11-12T12:00:00Z",
};
function page(
  items: AdminAnnouncement[] = [draft],
  index = 0,
  totalPages = 1,
): AdminAnnouncementsPage {
  return {
    items,
    total: items.length ? totalPages * items.length : 0,
    page: index,
    size: 20,
    totalPages,
  };
}
let wrapper: VueWrapper | undefined;
async function mounted() {
  wrapper = mount(AnnouncementsView, {
    global: {
      stubs: {
        AdminDialog: {
          props: ["title", "busy"],
          emits: ["close"],
          template:
            "<section class='test-dialog'><h2>{{ title }}</h2><slot/><slot name='footer'/></section>",
        },
      },
    },
  });
  await flushPromises();
  return wrapper;
}
function button(view: VueWrapper, text: string) {
  const found = view.findAll("button").find((item) => item.text() === text);
  if (!found) throw new Error(`Button not found: ${text}`);
  return found;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  session.identity.role = "super_admin";
  vi.resetAllMocks();
  api.announcements.mockResolvedValue(page());
  api.createAnnouncement.mockResolvedValue(draft);
  api.updateAnnouncement.mockResolvedValue(draft);
  api.publishAnnouncement.mockResolvedValue({ ...draft, published: true });
  api.withdrawAnnouncement.mockResolvedValue(draft);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

describe("后台公告管理", () => {
  it.each([{ dailyReminder: true }, { sponsorship: true }])(
    "普通管理员可预览受限公告，但不能编辑或发布：%j",
    async (flags) => {
      session.identity.role = "admin";
      api.announcements.mockResolvedValue(page([{ ...draft, ...flags }]));
      const view = await mounted();
      expect(
        view
          .findAll("button")
          .some((item) => item.text() === "编辑草稿" || item.text() === "发布"),
      ).toBe(false);
      expect(view.text()).toContain("仅超级管理员可编辑和发布");
      await button(view, "预览").trigger("click");
      expect(view.text()).toContain(draft.title);
      expect(api.publishAnnouncement).not.toHaveBeenCalled();
    },
  );
  it("普通管理员保留普通公告草稿和发布入口，隐藏受限选项", async () => {
    session.identity.role = "admin";
    const view = await mounted();
    expect(button(view, "发布").exists()).toBe(true);
    await button(view, "编辑草稿").trigger("click");
    expect(view.find("#announcement-daily-reminder").exists()).toBe(false);
    expect(view.find("#announcement-sponsorship").exists()).toBe(false);
    await view.get("#announcement-editor").trigger("submit");
    await flushPromises();
    expect(api.updateAnnouncement).toHaveBeenCalledWith(
      draft.id,
      expect.objectContaining({ dailyReminder: false, sponsorship: false }),
      expect.any(AbortSignal),
    );
  });
  it("常驻公告不附带私人赞赏码", async () => {
    const view = await mounted();
    await button(view, "编辑草稿").trigger("click");
    await view.get("#announcement-daily-reminder").setValue(true);
    await button(view, "预览效果").trigger("click");
    expect(view.find(".announcement-preview img").exists()).toBe(false);
    await view.get("#announcement-editor").trigger("submit");
    await flushPromises();
    expect(api.updateAnnouncement).toHaveBeenCalledWith(
      draft.id,
      expect.objectContaining({ dailyReminder: true, sponsorship: false }),
      expect.any(AbortSignal),
    );
    expect(api.publishAnnouncement).not.toHaveBeenCalled();
  });

  it("创建草稿只保存正文，未经确认不发布", async () => {
    const view = await mounted();
    await button(view, "写公告").trigger("click");
    await view.get("#announcement-title").setValue(" 新版本通知 ");
    await view.get("#announcement-content").setValue(" 先备份，再安装。 ");
    await view.get("#announcement-level").setValue("important");
    await view.get("#announcement-editor").trigger("submit");
    await flushPromises();
    expect(api.createAnnouncement).toHaveBeenCalledWith(
      {
        title: "新版本通知",
        content: "先备份，再安装。",
        level: "important",
        actionLabel: null,
        actionUrl: null,
        dailyReminder: false,
        sponsorship: false,
      },
      expect.any(AbortSignal),
    );
    expect(api.publishAnnouncement).not.toHaveBeenCalled();
    expect(view.text()).toContain("草稿已保存，确认发布后用户才会收到。");
    expect(view.find("#announcement-editor").exists()).toBe(false);
  });

  it("保存现有草稿保留重要级别与官网下载链接", async () => {
    const view = await mounted();
    await button(view, "编辑草稿").trigger("click");
    await view.get("#announcement-content").setValue("更新后的安装说明");
    await view.get("#announcement-editor").trigger("submit");
    await flushPromises();
    expect(api.updateAnnouncement).toHaveBeenCalledWith(
      "notice-1",
      {
        title: draft.title,
        content: "更新后的安装说明",
        level: "important",
        actionLabel: draft.actionLabel,
        actionUrl: draft.actionUrl,
        dailyReminder: false,
        sponsorship: false,
      },
      expect.any(AbortSignal),
    );
    expect(api.createAnnouncement).not.toHaveBeenCalled();
  });

  it("按钮文字与HTTPS链接需成对填写，拦截不安全链接", async () => {
    const view = await mounted();
    await button(view, "编辑草稿").trigger("click");
    for (const url of [
      "",
      "http://example.com",
      "javascript:alert(1)",
      "https://user:password@example.com/",
      "https://example.com/a b",
    ]) {
      await view.get("#announcement-action-url").setValue(url);
      await view.get("#announcement-editor").trigger("submit");
      await flushPromises();
      expect(view.get('[role="alert"]').text()).toMatch(/同时填写|HTTPS/);
      expect(api.updateAnnouncement).not.toHaveBeenCalled();
    }
  });

  it("发布需要确认，确认后只发送一次并阻止处理中重复提交", async () => {
    const pending = deferred<AdminAnnouncement>();
    api.publishAnnouncement.mockReturnValue(pending.promise);
    const view = await mounted();
    await button(view, "发布").trigger("click");
    expect(api.publishAnnouncement).not.toHaveBeenCalled();
    expect(view.text()).toContain("发布这条公告？");
    await button(view, "确认发布").trigger("click");
    expect(api.publishAnnouncement).toHaveBeenCalledTimes(1);
    expect(button(view, "正在处理…").attributes("disabled")).toBeDefined();
    pending.resolve({ ...draft, published: true });
    await flushPromises();
    expect(view.text()).toContain("公告已发布，用户可在软件中接收和阅读。");
  });

  it("已发布公告只能预览或撤下，取消撤下不请求后端", async () => {
    api.announcements.mockResolvedValue(
      page([{ ...draft, published: true, publishedAt: draft.updatedAt }]),
    );
    const view = await mounted();
    expect(view.text()).not.toContain("编辑草稿");
    await button(view, "撤下公告").trigger("click");
    expect(view.text()).toContain("撤下这条公告？");
    await button(view, "取消").trigger("click");
    expect(api.withdrawAnnouncement).not.toHaveBeenCalled();
    await button(view, "撤下公告").trigger("click");
    await button(view, "确认撤下").trigger("click");
    await flushPromises();
    expect(api.withdrawAnnouncement).toHaveBeenCalledWith(
      draft.id,
      expect.any(AbortSignal),
    );
  });

  it("失败时保留草稿和服务端错误，权限失效也不显示虚假成功", async () => {
    api.updateAnnouncement.mockRejectedValue(
      new Error("后台授权已失效，请重新登录。"),
    );
    const view = await mounted();
    await button(view, "编辑草稿").trigger("click");
    await view.get("#announcement-title").setValue("尚未保存的标题");
    await view.get("#announcement-editor").trigger("submit");
    await flushPromises();
    expect(view.get('[role="alert"]').text()).toContain("后台授权已失效");
    expect(
      view.get<HTMLInputElement>("#announcement-title").element.value,
    ).toBe("尚未保存的标题");
    expect(view.text()).not.toContain("草稿已保存");
  });

  it("正文按纯文本预览，不执行标签或危险链接", async () => {
    api.announcements.mockResolvedValue(
      page([
        {
          ...draft,
          content: '<img src=x onerror="alert(1)">',
          actionUrl: "javascript:alert(1)",
        },
      ]),
    );
    const view = await mounted();
    await button(view, "预览").trigger("click");
    const preview = view.get(".announcement-preview");
    expect(preview.text()).toContain('<img src=x onerror="alert(1)">');
    expect(preview.find("img").exists()).toBe(false);
    expect(preview.find("a").exists()).toBe(false);
  });

  it("支持分页，卸载时取消在途请求", async () => {
    api.announcements.mockResolvedValue(page([draft], 0, 2));
    const view = await mounted();
    const pending = deferred<AdminAnnouncementsPage>();
    api.announcements.mockReturnValueOnce(pending.promise);
    await button(view, "下一页").trigger("click");
    expect(api.announcements).toHaveBeenLastCalledWith(
      1,
      20,
      expect.any(AbortSignal),
    );
    const signal = api.announcements.mock.calls.at(-1)![2] as AbortSignal;
    view.unmount();
    wrapper = undefined;
    expect(signal.aborted).toBe(true);
    pending.resolve(page([{ ...draft, title: "卸载后返回" }], 1, 2));
    await flushPromises();
  });

  it("首次读取失败提供重试，不误显示空公告", async () => {
    api.announcements.mockRejectedValueOnce(new Error("无法连接后台"));
    const view = await mounted();
    expect(view.text()).toContain("公告暂时无法加载");
    expect(view.text()).not.toContain("还没有公告");
    await button(view, "重新加载").trigger("click");
    await flushPromises();
    expect(view.text()).toContain(draft.title);
  });
});
